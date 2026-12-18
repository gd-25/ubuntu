#!/usr/bin/env python3
"""UBUNTU local agent: listens to the Tapo camera RTSP stream and pushes the
dog's vocalizations (episodes) + heartbeats to Supabase.

Usage:
    python3 main.py               # normal mode (sends to Supabase)
    python3 main.py --dry-run     # logs to the console, sends nothing (calibration)

Config through a .env file (see .env.example) or environment variables.
"""

from __future__ import annotations

import argparse
import logging
import os
import signal
import subprocess
import sys
import tempfile
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

import requests

from clips import ClipRecorder, records_video, segment_output_args
from detector import (
    HOP_DURATION,
    WINDOW_DURATION,
    EpisodeTracker,
    NoiseTracker,
    WindowResult,
    YamnetClassifier,
)
from noises import NoiseRecorder, purge_old_noises
from uploader import Uploader

log = logging.getLogger("ubuntu")

SAMPLE_RATE = 16000
BYTES_PER_SAMPLE = 2  # s16le
HOP_BYTES = int(HOP_DURATION * SAMPLE_RATE) * BYTES_PER_SAMPLE
WINDOW_BYTES = int(WINDOW_DURATION * SAMPLE_RATE) * BYTES_PER_SAMPLE
HEARTBEAT_INTERVAL = 60  # s
MAX_RTSP_BACKOFF = 60  # s
# Audio watchdog: the Tapo serves audio to only one RTSP client at a time, and
# a connection can come up "without audio" if the slot is still held by a
# ghost session. If the stream stays below SILENT_RMS for SILENT_SECONDS,
# we reconnect after SILENT_RECONNECT_DELAY (time for the camera to free the
# slot). A truly silent home also triggers this cycle: harmless, the cut
# lasts ~2 s every 10 min.
SILENT_RMS = 0.004
SILENT_SECONDS = 600
SILENT_RECONNECT_DELAY = 90  # s
# Stall detection: if no audio window is processed during this delay while
# the stream is supposed to be alive (TCP socket dead after a camera reboot:
# read() blocks without error), the heartbeat thread kills ffmpeg to force
# a reconnection, and the status becomes camera_unreachable.
STALL_SECONDS = 30
# Socket I/O timeout of the RTSP demuxer (µs): a silent socket dies instead
# of blocking. (rtsp's `-timeout` option; `-rw_timeout` is gone in ffmpeg 8.)
FFMPEG_SOCKET_TIMEOUT_US = "15000000"


def load_env(path: Path) -> None:
    """Load a minimal .env file (KEY=VALUE) without overriding the environment."""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        os.environ.setdefault(key.strip(), value.strip().strip("'\""))


def utc_iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat()


class Agent:
    def __init__(self, args: argparse.Namespace):
        self.rtsp_url = os.environ.get("CAMERA_RTSP_URL", "")
        self.dog_id = os.environ.get("DOG_ID", "")
        self.device_name = os.environ.get("DEVICE_NAME", "asus-agent")
        threshold = float(os.environ.get("CONFIDENCE_THRESHOLD", "0.3"))
        self.dry_run = args.dry_run

        if not self.rtsp_url:
            sys.exit("CAMERA_RTSP_URL missing (see .env.example)")
        if not self.dry_run:
            for var in ("SUPABASE_URL", "SUPABASE_SERVICE_KEY", "DOG_ID"):
                if not os.environ.get(var):
                    sys.exit(f"{var} missing (see .env.example)")

        base = Path(__file__).resolve().parent
        self.tracker = EpisodeTracker(threshold=threshold)
        self.classifier = YamnetClassifier(
            model_path=str(base / "models" / "yamnet.tflite"),
            class_map_path=str(base / "models" / "yamnet_class_map.csv"),
        )
        self.uploader = Uploader(
            supabase_url=os.environ.get("SUPABASE_URL", ""),
            service_key=os.environ.get("SUPABASE_SERVICE_KEY", ""),
            queue_path=str(base / "queue.db"),
            dry_run=self.dry_run,
        )

        # Video clip per episode (disabled in dry-run and with CLIP_ENABLED=false).
        clips_enabled = (
            os.environ.get("CLIP_ENABLED", "true").lower() != "false" and not self.dry_run
        )
        self.clip_recorder = None
        if clips_enabled:
            self.clip_recorder = ClipRecorder(
                clip_dir=base / "clips_buffer",
                supabase_url=os.environ.get("SUPABASE_URL", ""),
                service_key=os.environ.get("SUPABASE_SERVICE_KEY", ""),
                dog_id=self.dog_id,
                on_uploaded=lambda episode_id, clip_path: self.uploader.enqueue_update(
                    "vocal_episodes", episode_id, {"clip_path": clip_path}
                ),
                should_record=self.video_session_open,
            )

        # "Other noises" capture: everything above the volume threshold during a
        # session, including what YAMNet does not keep (the faint whines it
        # misses). Requires clips.
        self.noise_tracker = None
        self.noise_recorder = None
        if self.clip_recorder and os.environ.get("NOISE_CAPTURE", "true").lower() != "false":
            self.noise_tracker = NoiseTracker()
            self.noise_recorder = NoiseRecorder(
                clip_dir=self.clip_recorder.clip_dir,
                supabase_url=os.environ.get("SUPABASE_URL", ""),
                service_key=os.environ.get("SUPABASE_SERVICE_KEY", ""),
                dog_id=self.dog_id,
                should_record=self.video_session_open,
            )

        self.started_at = time.time()
        self.stream_alive = False
        # Daily purge of noises older than 30 days.
        self.last_purge_at = 0.0
        self._supabase_url = os.environ.get("SUPABASE_URL", "").rstrip("/")
        self._service_key = os.environ.get("SUPABASE_SERVICE_KEY", "")
        self.last_rms = 0.0
        # Max since the last heartbeat: a snapshot would miss the barks
        # between two beats.
        self.max_rms = 0.0
        self.last_window_at = 0.0
        self._ffmpeg_proc = None
        self._stop = threading.Event()
        # The tracker is shared between the listening loop and the heartbeat thread.
        self._tracker_lock = threading.Lock()

    # ------------------------------------------------------------ lifecycle

    def run(self) -> None:
        signal.signal(signal.SIGINT, self._on_signal)
        signal.signal(signal.SIGTERM, self._on_signal)

        self.uploader.start()
        if self.clip_recorder:
            self.clip_recorder.start()
        if self.noise_recorder:
            self.noise_recorder.start()
        heartbeat = threading.Thread(
            target=self._heartbeat_loop, daemon=True, name="heartbeat"
        )
        heartbeat.start()

        backoff = 1.0
        while not self._stop.is_set():
            started = time.time()
            self._silent_reconnect = False
            try:
                self._listen_once()
            except Exception:
                log.exception("unexpected error in the listening loop")
            self.stream_alive = False
            with self._tracker_lock:
                events = self.tracker.flush()
            self._emit(events)
            self._flush_noises()
            if self._stop.is_set():
                break
            if self._silent_reconnect:
                log.warning(
                    "stream silent for %d min: reconnecting in %ds "
                    "(freeing the camera audio slot)",
                    SILENT_SECONDS // 60,
                    SILENT_RECONNECT_DELAY,
                )
                if self._stop.wait(timeout=SILENT_RECONNECT_DELAY):
                    break
                backoff = 1.0
                continue
            # Connection stable for > 1 min: start again from a short backoff.
            if time.time() - started > 60:
                backoff = 1.0
            log.warning("RTSP stream lost, reconnecting in %.0fs", backoff)
            if self._stop.wait(timeout=backoff):
                break
            backoff = min(backoff * 2, MAX_RTSP_BACKOFF)

        with self._tracker_lock:
            events = self.tracker.flush()
        self._emit(events)
        self._flush_noises()
        if self.clip_recorder:
            self.clip_recorder.stop()
        if self.noise_recorder:
            self.noise_recorder.stop()
        self.uploader.stop()
        log.info("agent stopped cleanly")

    def _on_signal(self, signum, _frame) -> None:
        log.info("signal %s received, stopping…", signum)
        self._stop.set()

    # ------------------------------------------------------------ pipeline

    def _listen_once(self) -> None:
        """One connection: start ffmpeg and consume the audio until it fails."""
        import numpy as np

        cmd = [
            "ffmpeg",
            "-nostdin",
            "-loglevel", "error",
            "-rtsp_transport", "tcp",
            # Silent socket (camera reboot) → error instead of blocking forever.
            "-timeout", FFMPEG_SOCKET_TIMEOUT_US,
            # Broken Tapo timestamps → endless dts warnings otherwise.
            "-use_wallclock_as_timestamps", "1",
            "-i", self.rtsp_url,
            # Output 1: raw audio for detection.
            "-map", "0:a",
            "-ac", "1",
            "-ar", str(SAMPLE_RATE),
            "-f", "s16le",
            "pipe:1",
        ]
        if self.clip_recorder:
            # Output 2: video+audio segments (ring buffer for clips).
            cmd += segment_output_args(self.clip_recorder.clip_dir)
        log.info("connecting to the RTSP stream…")
        # stderr to a file: a pipe nobody reads ends up full
        # (repeated Tapo dts warnings) and silently blocks ffmpeg.
        stderr_file = tempfile.TemporaryFile()
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=stderr_file)
        self._ffmpeg_proc = proc
        buffer = bytearray()
        last_loud = time.time()
        try:
            while not self._stop.is_set():
                chunk = proc.stdout.read(HOP_BYTES)
                if not chunk:
                    break
                if not self.stream_alive:
                    self.stream_alive = True
                    self.last_window_at = time.time()
                    log.info("RTSP stream connected, listening")
                buffer.extend(chunk)
                # Keep exactly one sliding window.
                if len(buffer) > WINDOW_BYTES:
                    del buffer[: len(buffer) - WINDOW_BYTES]
                if len(buffer) < WINDOW_BYTES:
                    continue

                now = time.time()
                self.last_window_at = now
                samples = (
                    np.frombuffer(bytes(buffer), dtype=np.int16).astype(np.float32)
                    / 32768.0
                )
                self.last_rms = float(np.sqrt(np.mean(samples**2)))
                self.max_rms = max(self.max_rms, self.last_rms)
                if self.last_rms >= SILENT_RMS:
                    last_loud = now
                elif now - last_loud > SILENT_SECONDS:
                    self._silent_reconnect = True
                    return
                confidence, family_scores, dog_score, veto_score, top_label = (
                    self.classifier.classify(samples)
                )
                window = WindowResult(
                    timestamp=now - WINDOW_DURATION,
                    confidence=confidence,
                    family_scores=family_scores,
                    dog_score=dog_score,
                    veto_score=veto_score,
                    rms=self.last_rms,
                    top_label=top_label,
                )
                if self.dry_run and confidence >= self.tracker.threshold:
                    best = max(family_scores, key=lambda k: family_scores[k])
                    log.info(
                        "🐶 window %s  conf=%.2f  dog=%.2f  veto=%.2f  family=%s  rms=%.4f",
                        "VETO" if window.vetoed else "positive",
                        confidence,
                        dog_score,
                        veto_score,
                        best,
                        self.last_rms,
                    )
                with self._tracker_lock:
                    events = self.tracker.push(window)
                    is_vocal = self.tracker.is_vocal
                self._emit(events)
                self._push_noise(window, is_vocal)
        finally:
            self._ffmpeg_proc = None
            stderr = b""
            try:
                proc.kill()
                proc.wait(timeout=5)
                stderr_file.seek(0)
                stderr = stderr_file.read()
            except Exception:
                pass
            finally:
                stderr_file.close()
            if stderr:
                log.warning("ffmpeg : %s", stderr.decode(errors="replace").strip()[-500:])

    def _emit(self, events) -> None:
        """Mirror the tracker's live events to Supabase.

        open → immediate INSERT (the app sees the episode ~2-3 s after it starts),
        update → extension PATCH, close → final PATCH + video clip,
        discard → DELETE (episode too short).
        """
        for ev in events:
            ep = ev.episode
            if ev.action == "open":
                log.info(
                    "🔴 episode OPEN %s  kind=%s  rms=%.4f  (%s)",
                    ev.episode_id[:8],
                    ep.kind,
                    ep.peak_rms,
                    utc_iso(ep.started_at),
                )
                self.uploader.enqueue_episode(
                    {
                        # Id generated by the tracker: stable from open to close,
                        # also used to attach the video clip (PATCH
                        # clip_path) once the upload is done.
                        "id": ev.episode_id,
                        "dog_id": self.dog_id or None,
                        "started_at": utc_iso(ep.started_at),
                        "ended_at": utc_iso(ep.ended_at),
                        "kind": ep.kind,
                        "avg_confidence": ep.avg_confidence,
                        "peak_confidence": ep.peak_confidence,
                        "peak_rms": ep.peak_rms,
                    }
                )
            elif ev.action in ("update", "close"):
                self.uploader.enqueue_update(
                    "vocal_episodes",
                    ev.episode_id,
                    {
                        "ended_at": utc_iso(ep.ended_at),
                        "kind": ep.kind,
                        "avg_confidence": ep.avg_confidence,
                        "peak_confidence": ep.peak_confidence,
                        "peak_rms": ep.peak_rms,
                    },
                )
                if ev.action == "close":
                    log.info(
                        "🔊 episode CLOSED %s  %s  %.1fs  avg=%.2f  peak=%.2f  rms=%.4f",
                        ev.episode_id[:8],
                        ep.kind,
                        ep.duration,
                        ep.avg_confidence,
                        ep.peak_confidence,
                        ep.peak_rms,
                    )
                    if self.clip_recorder:
                        # x-upsert: a close after a merge rewrites the same clip,
                        # only longer; never a duplicate.
                        self.clip_recorder.request(
                            ev.episode_id, ep.started_at, ep.ended_at
                        )
            elif ev.action == "discard":
                log.info("🗑 episode too short, discarded %s", ev.episode_id[:8])
                self.uploader.enqueue_delete("vocal_episodes", ev.episode_id)

    # ------------------------------------------------------- other noises

    def _push_noise(self, window: WindowResult, is_vocal: bool) -> None:
        """Track noises alongside the detected vocalizations.

        A noise covered by an episode is already in the session timeline:
        only the OTHER noises get recorded.
        """
        if not self.noise_tracker or not self.noise_recorder:
            return
        closed = self.noise_tracker.push(window, covered=is_vocal)
        for noise in closed:
            if noise.covered:
                continue
            self.noise_recorder.request(noise)

    def _flush_noises(self) -> None:
        if not self.noise_tracker or not self.noise_recorder:
            return
        for noise in self.noise_tracker.flush():
            if not noise.covered:
                self.noise_recorder.request(noise)

    def video_session_open(self) -> bool:
        """Is a solo session open for the dog?

        Video is only recorded during a solo session: outside one (absence
        not logged) and during a night session, the episode stays audio-only
        (night sessions log the noises, never the bedroom on video). Called
        from the clips thread (never the audio loop); when in doubt (network,
        Supabase outage), no clip: the episode stays orphaned, data kept.
        """
        try:
            resp = requests.get(
                f"{self._supabase_url}/rest/v1/sessions",
                params={
                    "dog_id": f"eq.{self.dog_id}",
                    "ended_at": "is.null",
                    "select": "id,kind",
                    "limit": "1",
                },
                headers={
                    "apikey": self._service_key,
                    "Authorization": f"Bearer {self._service_key}",
                },
                timeout=5,
            )
            resp.raise_for_status()
            return records_video(resp.json())
        except (requests.RequestException, ValueError) as exc:
            log.warning("session check failed (%s): no clip", exc)
            return False

    # ------------------------------------------------------------ heartbeat

    def _heartbeat_loop(self) -> None:
        while not self._stop.wait(timeout=HEARTBEAT_INTERVAL):
            # poll() expires the merge window even if the stream is
            # silent or cut (the database row is already up to date).
            with self._tracker_lock:
                events = self.tracker.poll(time.time())
            self._emit(events)
            # Stalled stream (dead socket): the main loop's read() blocks
            # without error, so we kill ffmpeg from here to unblock it, and
            # report the truth in the status.
            stalled = (
                self.stream_alive and time.time() - self.last_window_at > STALL_SECONDS
            )
            if stalled:
                log.warning(
                    "no audio window for %.0fs: stream stalled, stopping "
                    "ffmpeg to force a reconnection",
                    time.time() - self.last_window_at,
                )
                proc = self._ffmpeg_proc
                if proc is not None:
                    try:
                        proc.kill()
                    except Exception:
                        pass
            status = (
                "listening" if self.stream_alive and not stalled else "camera_unreachable"
            )
            rms, self.max_rms = self.max_rms, self.last_rms
            self.uploader.send_heartbeat(
                {
                    "dog_id": self.dog_id or None,
                    "at": utc_iso(time.time()),
                    "status": status,
                    "rms_level": round(rms, 5),
                }
            )
            # "Other noises" retention: one pass a day is enough
            # (it handles up to PURGE_BATCH rows, the rest waits).
            if self.noise_recorder and time.time() - self.last_purge_at > 86_400:
                self.last_purge_at = time.time()
                try:
                    purge_old_noises(
                        self._supabase_url, self._service_key, self.dog_id
                    )
                except Exception:
                    log.exception("noise purge failed")
            log.debug(
                "heartbeat status=%s rms=%.4f uptime=%.0fs queue=%d",
                status,
                self.last_rms,
                time.time() - self.started_at,
                self.uploader.queue_size(),
            )


def main() -> None:
    parser = argparse.ArgumentParser(description="Agent UBUNTU — Dog Alone Monitor")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="log classifications to the console without sending anything (calibration)",
    )
    parser.add_argument(
        "--env",
        default=str(Path(__file__).resolve().parent / ".env"),
        help="path of the .env file (default: ./agent/.env)",
    )
    parser.add_argument("-v", "--verbose", action="store_true", help="debug logs")
    args = parser.parse_args()

    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)-7s %(name)s  %(message)s",
        datefmt="%H:%M:%S",
    )
    load_env(Path(args.env))
    Agent(args).run()


if __name__ == "__main__":
    main()
