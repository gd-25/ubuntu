"""Capture of the "other noises" of an alone session.

The YAMNet detector misses very faint whines. Until it is recalibrated,
the agent records EVERY noise heard during a session (see NoiseTracker
in detector.py): one video clip per noise in the `clips` bucket,
`{dog_id}/noises/` subfolder, and an `ambient_noises` row. In the app,
the session detail lists these noises at the very bottom; a "whine"
button promotes the row to a real vocalization and keeps its clip safe
from the purge.

The `clips` bucket is reused (rather than a separate bucket) for two
reasons: its member RLS policies already exist, and a promoted noise keeps
its clip playable by the app's player without moving it. The requested
"lifetime" is enforced by `purge_old_noises`: 30 days for clips and rows
that were not promoted.
"""

from __future__ import annotations

import logging
import queue
import tempfile
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import requests

from clips import build_mp4, pick_segments, wait_for_final_segment
from detector import Noise

log = logging.getLogger("ubuntu.noises")

UPLOAD_TIMEOUT = 60  # s
REQUEST_TIMEOUT = 15  # s
RETENTION_DAYS = 30
PURGE_BATCH = 200


class NoiseRecorder:
    """Clip + `ambient_noises` row for each undetected noise.

    Runs in its own thread: it shares the ClipRecorder's segment buffer
    (same folder, same ffmpeg) but never writes to it; cleanup stays the
    ClipRecorder's job.
    """

    def __init__(
        self,
        clip_dir: Path,
        supabase_url: str,
        service_key: str,
        dog_id: str,
        should_record,  # callable() -> bool: is a solo session open?
        preroll: float = 2.0,
        postroll: float = 2.0,
    ):
        self.clip_dir = clip_dir
        self.base_url = supabase_url.rstrip("/")
        self.service_key = service_key
        self.dog_id = dog_id
        self.should_record = should_record
        self.preroll = preroll
        self.postroll = postroll

        self._queue: queue.Queue[Noise | None] = queue.Queue()
        self._worker = threading.Thread(target=self._run, daemon=True, name="noises")

    # ---------------------------------------------------------------- public

    def start(self) -> None:
        self._worker.start()

    def stop(self) -> None:
        self._queue.put(None)
        self._worker.join(timeout=10)

    def request(self, noise: Noise) -> None:
        """Record a noise (non-blocking; the session is checked afterwards)."""
        self._queue.put(noise)

    # ---------------------------------------------------------------- worker

    def _segments(self) -> list[tuple[Path, float]]:
        return [(p, p.stat().st_mtime) for p in self.clip_dir.glob("seg_*.mkv")]

    def _run(self) -> None:
        while True:
            noise = self._queue.get()
            if noise is None:
                return
            try:
                # Outside a solo session (night session, absence not logged): keep nothing;
                # the capture is only for reviewing alone sessions.
                if not self.should_record():
                    continue
                self._capture(noise)
            except Exception:
                log.exception("noise %s: failed", noise.noise_id[:8])

    def _capture(self, noise: Noise) -> None:
        clip_start = noise.started_at - self.preroll
        clip_end = noise.ended_at + self.postroll
        wait_for_final_segment(self._segments, clip_end)
        paths = pick_segments(self._segments(), clip_start, clip_end)
        if not paths:
            log.warning("noise %s: no segment available", noise.noise_id[:8])
            return

        clip_path = f"{self.dog_id}/noises/{noise.noise_id}.mp4"
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / f"{noise.noise_id}.mp4"
            if not build_mp4(paths, out):
                return
            if not self._upload(clip_path, out):
                return
        self._insert_row(noise, clip_path)
        log.info(
            "🔈 other noise %s  %.1fs  rms=%.4f  top=%s",
            noise.noise_id[:8],
            noise.duration,
            noise.peak_rms,
            noise.top_label or "?",
        )

    def _upload(self, clip_path: str, mp4: Path) -> bool:
        try:
            resp = requests.post(
                f"{self.base_url}/storage/v1/object/clips/{clip_path}",
                headers={
                    "apikey": self.service_key,
                    "Authorization": f"Bearer {self.service_key}",
                    "Content-Type": "video/mp4",
                    "x-upsert": "true",
                },
                data=mp4.read_bytes(),
                timeout=UPLOAD_TIMEOUT,
            )
            resp.raise_for_status()
            return True
        except requests.RequestException as exc:
            log.warning("noise %s: upload failed (%s)", clip_path, exc)
            return False

    def _insert_row(self, noise: Noise, clip_path: str) -> None:
        """The row is written only AFTER the upload: never a noise without a clip
        (the opposite, an orphan clip, is caught by the purge)."""
        payload = {
            "id": noise.noise_id,
            "dog_id": self.dog_id,
            "started_at": _utc_iso(noise.started_at),
            "ended_at": _utc_iso(noise.ended_at),
            "peak_rms": round(noise.peak_rms, 5),
            "top_label": noise.top_label or None,
            "dog_score": round(noise.dog_score, 4),
            "clip_path": clip_path,
        }
        try:
            resp = requests.post(
                f"{self.base_url}/rest/v1/ambient_noises",
                headers={
                    "apikey": self.service_key,
                    "Authorization": f"Bearer {self.service_key}",
                    "Content-Type": "application/json",
                    "Prefer": "return=minimal,resolution=merge-duplicates",
                },
                json=payload,
                timeout=REQUEST_TIMEOUT,
            )
            resp.raise_for_status()
        except requests.RequestException as exc:
            log.warning("noise %s: insert failed (%s)", noise.noise_id[:8], exc)


def _utc_iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat()


def purge_old_noises(
    supabase_url: str,
    service_key: str,
    dog_id: str,
    retention_days: int = RETENTION_DAYS,
) -> int:
    """Delete the clips and rows of NON-promoted noises older than N days.

    This is the "lifetime" of the temporary storage: a noise promoted to
    whine keeps its clip forever (recalibration dataset).
    Returns the number of purged noises.
    """
    base = supabase_url.rstrip("/")
    headers = {
        "apikey": service_key,
        "Authorization": f"Bearer {service_key}",
        "Content-Type": "application/json",
    }
    cutoff = (datetime.now(timezone.utc) - timedelta(days=retention_days)).isoformat()
    try:
        resp = requests.get(
            f"{base}/rest/v1/ambient_noises",
            params={
                "dog_id": f"eq.{dog_id}",
                "promoted": "is.false",
                "started_at": f"lt.{cutoff}",
                "select": "id,clip_path",
                "limit": str(PURGE_BATCH),
            },
            headers=headers,
            timeout=REQUEST_TIMEOUT,
        )
        resp.raise_for_status()
        rows = resp.json()
    except (requests.RequestException, ValueError) as exc:
        log.warning("noise purge: read failed (%s)", exc)
        return 0
    if not rows:
        return 0

    prefixes = [row["clip_path"] for row in rows if row.get("clip_path")]
    if prefixes:
        try:
            resp = requests.delete(
                f"{base}/storage/v1/object/clips",
                headers=headers,
                json={"prefixes": prefixes},
                timeout=REQUEST_TIMEOUT,
            )
            resp.raise_for_status()
        except requests.RequestException as exc:
            # Keep the rows: the purge will run again tomorrow.
            log.warning("noise purge: clip deletion failed (%s)", exc)
            return 0

    ids = ",".join(row["id"] for row in rows)
    try:
        resp = requests.delete(
            f"{base}/rest/v1/ambient_noises",
            params={"id": f"in.({ids})"},
            headers=headers,
            timeout=REQUEST_TIMEOUT,
        )
        resp.raise_for_status()
    except requests.RequestException as exc:
        log.warning("noise purge: row deletion failed (%s)", exc)
        return 0
    log.info("🧹 %d noise(s) older than %d days purged", len(rows), retention_days)
    return len(rows)
