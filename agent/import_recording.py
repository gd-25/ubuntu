#!/usr/bin/env python3
"""Import a recorded alone session after the fact.

Use case: no camera on site (holidays, another home…). A phone or iPad records
the session (Voice Memos), then the file goes through the SAME detection as
the live agent (YAMNet + EpisodeTracker hysteresis), and the session and its
episodes are created in Supabase as if the agent had been listening.

Usage:
    # Analysis only (nothing written), handy to check the calibration:
    python3 import_recording.py recording.m4a --dry-run

    # Import (start time read from the file metadata):
    python3 import_recording.py recording.m4a

    # Import with explicit times (Europe/Paris by default):
    python3 import_recording.py recording.m4a --start 14:30 --end 15:30

What the import does:
- creates the session (or reuses the one already covering the time range);
- inserts the episodes (the Postgres trigger attaches them to the session);
- cuts and uploads one audio clip per episode (`clips` bucket), playable from
  the app like camera clips (--no-clips to skip).

Safety net: if episodes already exist in the range, the import stops (rerun
with --replace to replace them, e.g. after a threshold change).

Config: agent/.env (SUPABASE_URL, SUPABASE_SERVICE_KEY, DOG_ID,
CONFIDENCE_THRESHOLD), same as the live agent.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import subprocess
import sys
import tempfile
from collections import Counter
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import BinaryIO, Callable, Iterable, Iterator
from zoneinfo import ZoneInfo

from detector import (
    HOP_DURATION,
    NOISE_RMS,
    WINDOW_DURATION,
    Episode,
    EpisodeTracker,
    WindowResult,
)

log = logging.getLogger("ubuntu.import")

SAMPLE_RATE = 16000
BYTES_PER_SAMPLE = 2  # s16le
HOP_BYTES = int(HOP_DURATION * SAMPLE_RATE) * BYTES_PER_SAMPLE
WINDOW_BYTES = int(WINDOW_DURATION * SAMPLE_RATE) * BYTES_PER_SAMPLE
# Same rule as close-session: last episode ended < 30 s before the end.
RETURN_SILENCE_THRESHOLD = 30.0
CLIP_PREROLL = 2.0
CLIP_POSTROLL = 3.0
REQUEST_TIMEOUT = 30
UPLOAD_TIMEOUT = 60

BASE = Path(__file__).resolve().parent


# ------------------------------------------------------------------ analysis


@dataclass
class AnalysisStats:
    windows: int = 0
    positives: int = 0
    vetoed: int = 0
    max_confidence: float = 0.0
    # Best YAMNet class of "loud" windows (above the room's background
    # level): helps understand what the microphone heard.
    loud_labels: Counter | None = None

    def __post_init__(self) -> None:
        if self.loud_labels is None:
            self.loud_labels = Counter()


def iter_pcm_windows(stream: BinaryIO) -> Iterator[tuple[float, bytes]]:
    """Split a 16 kHz mono s16le PCM stream into sliding windows.

    Same slicing as the live loop (0.975 s window, 0.5 s hop). Yields
    (offset of the window start in seconds, window bytes).
    """
    buffer = bytearray()
    consumed = 0
    while True:
        chunk = stream.read(HOP_BYTES)
        if not chunk:
            return
        consumed += len(chunk)
        buffer.extend(chunk)
        if len(buffer) > WINDOW_BYTES:
            del buffer[: len(buffer) - WINDOW_BYTES]
        if len(buffer) < WINDOW_BYTES:
            continue
        offset = (consumed - WINDOW_BYTES) / (SAMPLE_RATE * BYTES_PER_SAMPLE)
        yield offset, bytes(buffer)


def collect_episodes(
    windows: Iterable[WindowResult], tracker: EpisodeTracker
) -> list[tuple[str, Episode]]:
    """Replay the windows through the live tracker and keep the final state.

    open/update/close events for the same id overwrite the previous version;
    a discard removes the episode.
    """
    episodes: dict[str, Episode] = {}

    def apply(events) -> None:
        for ev in events:
            if ev.action == "discard":
                episodes.pop(ev.episode_id, None)
            elif ev.episode is not None:
                episodes[ev.episode_id] = ev.episode

    for window in windows:
        apply(tracker.push(window))
    apply(tracker.flush())
    return sorted(episodes.items(), key=lambda item: item[1].started_at)


def analyze_file(
    path: Path,
    classify: Callable,
    threshold: float,
    stats: AnalysisStats,
    progress_every: float = 300.0,
) -> list[tuple[str, Episode]]:
    """Decode the file with ffmpeg and run it through YAMNet + EpisodeTracker.

    Episode timestamps are OFFSETS in seconds from the start of the recording
    (shifted to wall-clock time when writing).
    """
    import numpy as np

    cmd = [
        "ffmpeg", "-nostdin", "-loglevel", "error",
        "-i", str(path),
        "-vn", "-ac", "1", "-ar", str(SAMPLE_RATE), "-f", "s16le", "pipe:1",
    ]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    next_progress = progress_every

    def windows() -> Iterator[WindowResult]:
        nonlocal next_progress
        for offset, raw in iter_pcm_windows(proc.stdout):
            samples = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
            rms = float(np.sqrt(np.mean(samples**2)))
            confidence, family_scores, dog_score, veto_score, top_label = classify(samples)
            window = WindowResult(
                timestamp=offset,
                confidence=confidence,
                family_scores=family_scores,
                dog_score=dog_score,
                veto_score=veto_score,
                rms=rms,
                top_label=top_label,
            )
            stats.windows += 1
            stats.max_confidence = max(stats.max_confidence, confidence)
            if confidence >= threshold:
                if window.vetoed:
                    stats.vetoed += 1
                else:
                    stats.positives += 1
                log.debug(
                    "🐶 %s  conf=%.2f dog=%.2f veto=%.2f top=%s rms=%.4f",
                    fmt_offset(offset), confidence, dog_score, veto_score, top_label, rms,
                )
            if rms >= NOISE_RMS and top_label:
                stats.loud_labels[top_label] += 1
            if offset >= next_progress:
                log.info("… %s analyzed", fmt_offset(offset))
                next_progress += progress_every
            yield window

    try:
        episodes = collect_episodes(windows(), EpisodeTracker(threshold=threshold))
    finally:
        stderr = proc.stderr.read() if proc.stderr else b""
        proc.wait()
    if proc.returncode != 0:
        sys.exit(f"ffmpeg failed: {stderr.decode(errors='replace').strip()[-500:]}")
    return episodes


# ---------------------------------------------------------------------- file


def probe(path: Path) -> tuple[float, datetime | None]:
    """Duration (s) and creation date (UTC) from the file metadata."""
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration:format_tags",
         "-of", "json", str(path)],
        capture_output=True, text=True, check=True,
    ).stdout
    fmt = json.loads(out).get("format", {})
    duration = float(fmt.get("duration", 0.0))
    created = None
    raw = (fmt.get("tags") or {}).get("creation_time")
    if raw:
        try:
            created = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        except ValueError:
            created = None
    return duration, created


def parse_when(value: str, tz: ZoneInfo, ref_day: date) -> datetime:
    """'14:30', '14:30:15', '2026-12-05 14:30' → timezone-aware datetime."""
    formats = ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%dT%H:%M:%S",
               "%Y-%m-%dT%H:%M", "%H:%M:%S", "%H:%M", "%Hh%M", "%Hh")
    for fmt in formats:
        try:
            parsed = datetime.strptime(value.strip(), fmt)
        except ValueError:
            continue
        if not fmt.startswith("%Y"):
            parsed = datetime.combine(ref_day, parsed.time())
        return parsed.replace(tzinfo=tz)
    raise SystemExit(f"Unreadable time: {value!r} (formats: 14:30, 2026-12-05 14:30)")


def fmt_offset(seconds: float) -> str:
    seconds = int(seconds)
    return f"{seconds // 3600:d}:{seconds % 3600 // 60:02d}:{seconds % 60:02d}"


def utc_iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat()


def extract_clip(src: Path, start: float, end: float, out: Path) -> bool:
    """Cut [start, end] (offsets) into an AAC audio mp4 the app can play."""
    begin = max(0.0, start - CLIP_PREROLL)
    duration = (end + CLIP_POSTROLL) - begin
    result = subprocess.run(
        ["ffmpeg", "-nostdin", "-loglevel", "error", "-y",
         "-ss", f"{begin:.3f}", "-i", str(src), "-t", f"{duration:.3f}",
         "-vn", "-ac", "1", "-c:a", "aac", "-b:a", "64k",
         "-movflags", "+faststart", str(out)],
        capture_output=True,
    )
    if result.returncode != 0:
        log.warning("clip failed: %s", result.stderr.decode(errors="replace")[-300:])
        return False
    return True


# ------------------------------------------------------------------ Supabase


class Supabase:
    def __init__(self, url: str, key: str):
        import requests

        self._requests = requests
        self.rest = url.rstrip("/") + "/rest/v1"
        self.storage = url.rstrip("/") + "/storage/v1/object"
        self.headers = {"apikey": key}
        # Legacy key (service_role JWT): also sent as Bearer. The new secret
        # keys (sb_secret_…) are not JWTs: apikey header only.
        if key.startswith("eyJ"):
            self.headers["Authorization"] = f"Bearer {key}"

    def _check(self, resp) -> None:
        if resp.status_code >= 400:
            raise SystemExit(f"Supabase {resp.status_code}: {resp.text[:500]}")

    def select(self, table: str, params: dict) -> list[dict]:
        resp = self._requests.get(
            f"{self.rest}/{table}", params=params, headers=self.headers,
            timeout=REQUEST_TIMEOUT,
        )
        self._check(resp)
        return resp.json()

    def insert(self, table: str, rows: list[dict] | dict) -> list[dict]:
        resp = self._requests.post(
            f"{self.rest}/{table}", json=rows,
            headers={**self.headers, "Content-Type": "application/json",
                     "Prefer": "return=representation"},
            timeout=REQUEST_TIMEOUT,
        )
        self._check(resp)
        return resp.json()

    def delete(self, table: str, params: dict) -> None:
        resp = self._requests.delete(
            f"{self.rest}/{table}", params=params, headers=self.headers,
            timeout=REQUEST_TIMEOUT,
        )
        self._check(resp)

    def upload_clip(self, clip_path: str, data: bytes) -> bool:
        try:
            resp = self._requests.post(
                f"{self.storage}/clips/{clip_path}", data=data,
                headers={**self.headers, "Content-Type": "video/mp4", "x-upsert": "true"},
                timeout=UPLOAD_TIMEOUT,
            )
        except self._requests.RequestException as exc:
            log.warning("clip upload %s failed: %s", clip_path, exc)
            return False
        if resp.status_code >= 400:
            log.warning("clip upload %s failed: %s %s", clip_path,
                        resp.status_code, resp.text[:200])
            return False
        return True


def write_to_supabase(
    args: argparse.Namespace,
    episodes: list[tuple[str, Episode]],
    start: datetime,
    end: datetime,
) -> None:
    url = os.environ.get("SUPABASE_URL", "")
    key = os.environ.get("SUPABASE_SERVICE_KEY") or os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    dog_id = os.environ.get("DOG_ID", "")
    for name, value in (("SUPABASE_URL", url), ("SUPABASE_SERVICE_KEY", key), ("DOG_ID", dog_id)):
        if not value:
            sys.exit(f"{name} missing (agent/.env, see .env.example), or use --dry-run")
    db = Supabase(url, key)
    start_iso, end_iso = utc_iso(start), utc_iso(end)

    # 1. Episodes already in the range → avoid duplicates.
    existing = db.select("vocal_episodes", {
        "dog_id": f"eq.{dog_id}",
        "and": f"(started_at.gte.{start_iso},started_at.lte.{end_iso})",
        "select": "id,started_at",
    })
    if existing and not args.replace:
        sys.exit(
            f"{len(existing)} episode(s) already exist between {start:%H:%M} and {end:%H:%M}. "
            "Rerun with --replace to replace them."
        )

    # 2. Session: reuse the one overlapping the range, otherwise create one.
    overlapping = db.select("sessions", {
        "dog_id": f"eq.{dog_id}",
        "started_at": f"lt.{end_iso}",
        "or": f"(ended_at.is.null,ended_at.gt.{start_iso})",
        "select": "id,started_at,ended_at",
        "order": "started_at.asc",
    })
    if len(overlapping) > 1:
        sys.exit(f"Several sessions overlap the range: {overlapping}. Sort them out in the app.")

    if existing:
        db.delete("vocal_episodes", {"id": f"in.({','.join(e['id'] for e in existing)})"})
        log.info("🗑 %d previous episode(s) deleted (--replace)", len(existing))

    if overlapping:
        session_id = overlapping[0]["id"]
        log.info("↪ reusing existing session %s (%s → %s)", session_id,
                 overlapping[0]["started_at"], overlapping[0]["ended_at"])
    else:
        last_end = max((ep.ended_at for _, ep in episodes), default=None)
        returned_during = (
            last_end is not None
            and (end - start).total_seconds() - last_end < RETURN_SILENCE_THRESHOLD
        )
        notes = args.notes or f"Imported from the audio recording \"{args.file.name}\"."
        row = db.insert("sessions", {
            "dog_id": dog_id,
            "trigger": "manual",
            "started_at": start_iso,
            "ended_at": end_iso,
            "solitude_type": "away",
            "returned_during_vocalization": returned_during,
            "notes": notes,
        })[0]
        session_id = row["id"]
        log.info("✅ session created: %s", session_id)

    # 3. Audio clips, then episodes (clip_path set right away).
    rows = []
    with tempfile.TemporaryDirectory() as tmp:
        for episode_id, ep in episodes:
            clip_path = None
            if not args.no_clips:
                out = Path(tmp) / f"{episode_id}.mp4"
                candidate = f"{dog_id}/{episode_id}.mp4"
                if extract_clip(args.file, ep.started_at, ep.ended_at, out) and \
                        db.upload_clip(candidate, out.read_bytes()):
                    clip_path = candidate
            rows.append({
                "id": episode_id,
                "dog_id": dog_id,
                "session_id": session_id,
                "started_at": utc_iso(start + timedelta(seconds=ep.started_at)),
                "ended_at": utc_iso(start + timedelta(seconds=ep.ended_at)),
                "kind": ep.kind,
                "avg_confidence": ep.avg_confidence,
                "peak_confidence": ep.peak_confidence,
                "peak_rms": ep.peak_rms,
                "clip_path": clip_path,
            })
    if rows:
        db.insert("vocal_episodes", rows)
    clips = sum(1 for r in rows if r["clip_path"])
    log.info("✅ %d episode(s) inserted (%d audio clip(s))", len(rows), clips)


# ---------------------------------------------------------------------- main


def load_env(path: Path) -> None:
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, _, v = line.partition("=")
        os.environ.setdefault(k.strip(), v.strip().strip("'\""))


def print_report(
    episodes: list[tuple[str, Episode]],
    stats: AnalysisStats,
    start: datetime,
    end: datetime,
) -> None:
    total = (end - start).total_seconds()
    print()
    print(f"Session {start:%d/%m %H:%M:%S} → {end:%H:%M:%S}  ({fmt_offset(total)})")
    print(f"Windows: {stats.windows}  positive: {stats.positives}  "
          f"vetoed: {stats.vetoed}  max conf: {stats.max_confidence:.2f}")
    if stats.loud_labels:
        top = ", ".join(f"{label} ×{n}" for label, n in stats.loud_labels.most_common(8))
        print(f"Sounds heard (top YAMNet classes): {top}")
    print()
    if not episodes:
        print("No vocalization episode detected. 🎉")
        return
    by_kind: Counter = Counter()
    for _, ep in episodes:
        by_kind[ep.kind] += ep.duration
        at = start + timedelta(seconds=ep.started_at)
        print(f"  {at:%H:%M:%S}  (+{fmt_offset(ep.started_at)})  {ep.kind:<5} "
              f"{ep.duration:5.1f} s  avg={ep.avg_confidence:.2f}  peak={ep.peak_confidence:.2f}")
    vocal = sum(by_kind.values())
    first = episodes[0][1].started_at
    print()
    print(f"{len(episodes)} episode(s), {vocal:.0f} s of vocalization "
          f"({', '.join(f'{k} {v:.0f} s' for k, v in by_kind.items())})")
    print(f"First vocalization after {fmt_offset(first)}, "
          f"{max(0.0, 100 * (1 - vocal / total)):.1f} % calm")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Analyze a session audio recording (YAMNet) and import it into Supabase.",
    )
    parser.add_argument("file", type=Path, help="audio file (m4a, mp3, wav…)")
    parser.add_argument("--start", help="start time (14:30 or 2026-12-05 14:30); "
                        "default: the file's creation date")
    parser.add_argument("--end", help="end time; default: start + file duration")
    parser.add_argument("--tz", default="Europe/Paris", help="time zone of the given times")
    parser.add_argument("--threshold", type=float, help="confidence threshold (default: .env or 0.3)")
    parser.add_argument("--notes", help="session note (default: the file name)")
    parser.add_argument("--dry-run", action="store_true", help="analysis only, nothing written")
    parser.add_argument("--no-clips", action="store_true", help="do not upload audio clips")
    parser.add_argument("--replace", action="store_true",
                        help="replace episodes already in the range")
    parser.add_argument("-v", "--verbose", action="store_true", help="log every positive window")
    args = parser.parse_args()

    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
        datefmt="%H:%M:%S",
    )
    load_env(BASE / ".env")
    load_env(BASE.parent / ".env")

    if not args.file.exists():
        sys.exit(f"File not found: {args.file}")
    tz = ZoneInfo(args.tz)
    duration, created = probe(args.file)
    ref_day = (created.astimezone(tz).date() if created else datetime.now(tz).date())

    if args.start:
        start = parse_when(args.start, tz, ref_day)
        if created and abs((start - created).total_seconds()) > 300:
            log.warning("⚠️  given start %s ≠ file creation time %s",
                        f"{start:%H:%M:%S}", f"{created.astimezone(tz):%H:%M:%S}")
    elif created:
        start = created.astimezone(tz)
        log.info("start read from the file metadata: %s", f"{start:%d/%m %H:%M:%S}")
    else:
        sys.exit("No creation date in the file: pass --start.")
    end = parse_when(args.end, tz, start.date()) if args.end else start + timedelta(seconds=duration)
    if end <= start:
        sys.exit("The end must be after the start.")
    if args.end and abs((end - start).total_seconds() - duration) > 120:
        log.warning("⚠️  range %s → %s (%s) ≠ file duration (%s)",
                    f"{start:%H:%M}", f"{end:%H:%M}",
                    fmt_offset((end - start).total_seconds()), fmt_offset(duration))

    threshold = args.threshold or float(os.environ.get("CONFIDENCE_THRESHOLD", "0.3"))
    log.info("analyzing %s (%s), threshold %.2f…", args.file.name, fmt_offset(duration), threshold)

    from detector import YamnetClassifier

    classifier = YamnetClassifier(
        model_path=str(BASE / "models" / "yamnet.tflite"),
        class_map_path=str(BASE / "models" / "yamnet_class_map.csv"),
    )
    stats = AnalysisStats()
    episodes = analyze_file(args.file, classifier.classify, threshold, stats)

    # Keep only what falls inside the session (the file may be longer).
    session_seconds = (end - start).total_seconds()
    episodes = [(i, ep) for i, ep in episodes if ep.started_at < session_seconds]
    for _, ep in episodes:
        ep.ended_at = min(ep.ended_at, session_seconds)

    print_report(episodes, stats, start, end)
    if args.dry_run:
        print("\n(dry run: nothing was written to Supabase)")
        return
    write_to_supabase(args, episodes, start, end)


if __name__ == "__main__":
    main()
