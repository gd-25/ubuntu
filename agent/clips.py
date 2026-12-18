"""Video clip per episode.

The main ffmpeg (see main.py) continuously writes video+audio segments of
SEGMENT_SECONDS into an on-disk ring buffer. For each episode,
ClipRecorder assembles the segments covering [start - preroll, end + postroll],
remuxes them to mp4 (video copied, audio re-encoded to AAC: the Tapo's a-law
is not valid in mp4), uploads to Supabase Storage (`clips` bucket, path
{dog_id}/{episode_id}.mp4), then sets clip_path on the episode.

Everything runs in a dedicated thread: assembly waits for the last segment
to be closed (up to ~15 s) without blocking the audio loop.
"""

from __future__ import annotations

import logging
import queue
import subprocess
import tempfile
import threading
import time
from pathlib import Path

import requests

log = logging.getLogger("ubuntu.clips")

SEGMENT_SECONDS = 4
# Buffer: enough for the preroll + a long episode waiting for a merge.
BUFFER_SECONDS = 150
FINAL_SEGMENT_TIMEOUT = 15  # max wait (s) for the segment covering the end
UPLOAD_TIMEOUT = 60  # s


def records_video(open_sessions: list[dict]) -> bool:
    """Should the camera keep video, given the dog's open sessions?

    Only a solo session records video. A night session logs the noises
    (episodes stay attached to it) but never films. A row without a kind
    predates night sessions: it is a solo session.
    """
    return any(row.get("kind", "solo") == "solo" for row in open_sessions)


def segment_output_args(clip_dir: Path) -> list[str]:
    """Extra ffmpeg output: video+audio segments in a ring buffer.

    Matroska rather than TS/MP4: it accepts the Tapo's a-law as-is in copy mode.
    """
    return [
        "-map", "0",
        "-c", "copy",
        "-f", "segment",
        "-segment_time", str(SEGMENT_SECONDS),
        "-segment_format", "matroska",
        "-reset_timestamps", "1",
        str(clip_dir / "seg_%06d.mkv"),
    ]


def pick_segments(
    segments: list[tuple[Path, float]],
    clip_start: float,
    clip_end: float,
    segment_seconds: float = SEGMENT_SECONDS,
) -> list[Path]:
    """Select the segments covering [clip_start, clip_end].

    `segments`: [(path, mtime)] where mtime ≈ END time of the segment (the
    file is closed when the segment ends). Pure: unit tested.
    """
    picked = [
        (mtime, path)
        for path, mtime in segments
        if mtime >= clip_start and mtime - segment_seconds <= clip_end
    ]
    return [path for _, path in sorted(picked)]


def wait_for_final_segment(segments, clip_end: float) -> None:
    """Wait (at most FINAL_SEGMENT_TIMEOUT) for the end segment to be closed.

    `segments`: callable returning [(path, mtime)].
    """
    deadline = time.time() + FINAL_SEGMENT_TIMEOUT
    while time.time() < deadline:
        if any(mtime >= clip_end for _, mtime in segments()):
            return
        time.sleep(0.5)


def build_mp4(paths: list[Path], out: Path) -> bool:
    """Concatenate mkv segments into an mp4 (video copied, audio in AAC)."""
    with tempfile.TemporaryDirectory() as tmp:
        concat_list = Path(tmp) / "list.txt"
        concat_list.write_text(
            "".join(f"file '{p.as_posix()}'\n" for p in paths), encoding="utf-8"
        )
        cmd = [
            "ffmpeg", "-nostdin", "-loglevel", "error",
            "-f", "concat", "-safe", "0", "-i", str(concat_list),
            "-c:v", "copy", "-c:a", "aac", "-b:a", "48k",
            "-movflags", "+faststart",
            str(out),
        ]
        result = subprocess.run(cmd, capture_output=True, timeout=60)
        if result.returncode != 0 or not out.exists():
            log.warning("remux failed (%s)", result.stderr.decode(errors="replace")[-300:])
            return False
    return True


class ClipRecorder:
    def __init__(
        self,
        clip_dir: Path,
        supabase_url: str,
        service_key: str,
        dog_id: str,
        on_uploaded,  # callable(episode_id, clip_path)
        should_record=None,  # callable() -> bool: None = always
        preroll: float = 4.0,
        postroll: float = 2.0,
    ):
        self.clip_dir = clip_dir
        self.storage_url = supabase_url.rstrip("/") + "/storage/v1/object/clips"
        self.headers = {
            "apikey": service_key,
            "Authorization": f"Bearer {service_key}",
            "Content-Type": "video/mp4",
            "x-upsert": "true",
        }
        self.dog_id = dog_id
        self.on_uploaded = on_uploaded
        # Video is only recorded during a session: orphan episodes
        # (night, absence not logged…) stay audio-only. Checked in THIS
        # thread so the audio loop is never blocked.
        self.should_record = should_record
        self.preroll = preroll
        self.postroll = postroll

        self._queue: queue.Queue[tuple[str, float, float] | None] = queue.Queue()
        self._worker = threading.Thread(target=self._run, daemon=True, name="clips")

        self.clip_dir.mkdir(parents=True, exist_ok=True)
        for old in self.clip_dir.glob("seg_*.mkv"):
            old.unlink(missing_ok=True)

    def start(self) -> None:
        self._worker.start()

    def stop(self) -> None:
        self._queue.put(None)
        self._worker.join(timeout=10)

    def request(self, episode_id: str, started_at: float, ended_at: float) -> None:
        """Request a clip for an episode (non-blocking)."""
        self._queue.put((episode_id, started_at, ended_at))

    # ---------------------------------------------------------------- worker

    def _run(self) -> None:
        while True:
            try:
                item = self._queue.get(timeout=30)
            except queue.Empty:
                self._cleanup()
                continue
            if item is None:
                return
            episode_id, started_at, ended_at = item
            try:
                if self.should_record is not None and not self.should_record():
                    log.info("clip %s: no session, audio-only episode", episode_id)
                else:
                    self._make_clip(episode_id, started_at, ended_at)
            except Exception:
                log.exception("clip %s: failed", episode_id)
            self._cleanup()

    def _segments(self) -> list[tuple[Path, float]]:
        return [(p, p.stat().st_mtime) for p in self.clip_dir.glob("seg_*.mkv")]

    def _cleanup(self) -> None:
        cutoff = time.time() - BUFFER_SECONDS
        for path, mtime in self._segments():
            if mtime < cutoff:
                path.unlink(missing_ok=True)

    def _make_clip(self, episode_id: str, started_at: float, ended_at: float) -> None:
        clip_start = started_at - self.preroll
        clip_end = ended_at + self.postroll

        wait_for_final_segment(self._segments, clip_end)

        paths = pick_segments(self._segments(), clip_start, clip_end)
        if not paths:
            log.warning("clip %s: no segment available", episode_id)
            return

        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / f"{episode_id}.mp4"
            if not build_mp4(paths, out):
                log.warning("clip %s: remux failed", episode_id)
                return
            self._upload(episode_id, out)

    def _upload(self, episode_id: str, mp4: Path) -> None:
        clip_path = f"{self.dog_id}/{episode_id}.mp4"
        try:
            resp = requests.post(
                f"{self.storage_url}/{clip_path}",
                headers=self.headers,
                data=mp4.read_bytes(),
                timeout=UPLOAD_TIMEOUT,
            )
            resp.raise_for_status()
        except requests.RequestException as exc:
            log.warning("clip %s: upload failed (%s)", episode_id, exc)
            return
        log.info("🎬 clip uploaded: %s (%.0f kB)", clip_path, mp4.stat().st_size / 1024)
        self.on_uploaded(episode_id, clip_path)
