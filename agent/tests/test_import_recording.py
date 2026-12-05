"""Tests de l'import a posteriori (découpage, rejeu du tracker, heures)."""

import io
import sys
from datetime import date
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from detector import EpisodeTracker, WindowResult  # noqa: E402
from import_recording import (  # noqa: E402
    HOP_BYTES,
    WINDOW_BYTES,
    collect_episodes,
    iter_pcm_windows,
    parse_when,
)

PARIS = ZoneInfo("Europe/Paris")


def win(t: float, conf: float) -> WindowResult:
    return WindowResult(timestamp=t, confidence=conf, family_scores={"bark": conf})


def test_windows_follow_live_hop():
    # 3 s de PCM → première fenêtre complète puis une tous les 0,5 s.
    pcm = io.BytesIO(b"\x00" * (16000 * 2 * 3))
    windows = list(iter_pcm_windows(pcm))
    assert all(len(raw) == WINDOW_BYTES for _, raw in windows)
    offsets = [round(o, 3) for o, _ in windows]
    assert offsets[0] == round((2 * HOP_BYTES - WINDOW_BYTES) / 32000, 3)
    assert all(round(b - a, 3) == 0.5 for a, b in zip(offsets, offsets[1:]))


def test_collect_keeps_final_state_and_drops_short():
    windows = []
    t = 0.0
    # Calme 5 s, vocalise 6 s, calme 10 s, puis un sursaut trop court.
    for conf, seconds in ((0.0, 5), (0.9, 6), (0.0, 10), (0.9, 1.5), (0.0, 10)):
        for _ in range(int(seconds / 0.5)):
            windows.append(win(t, conf))
            t += 0.5
    episodes = collect_episodes(windows, EpisodeTracker(threshold=0.3))
    assert len(episodes) == 2
    first = episodes[0][1]
    assert 4.5 <= first.started_at <= 6.0
    assert first.duration >= 5.0
    assert first.kind == "bark"


def test_collect_merges_close_bursts_into_one_row():
    windows = []
    t = 0.0
    for conf, seconds in ((0.9, 3), (0.0, 4.5), (0.9, 3), (0.0, 10)):
        for _ in range(int(seconds / 0.5)):
            windows.append(win(t, conf))
            t += 0.5
    episodes = collect_episodes(windows, EpisodeTracker(threshold=0.3))
    assert len(episodes) == 1


def test_parse_when_formats():
    day = date(2026, 12, 5)
    assert parse_when("14:30", PARIS, day).isoformat() == "2026-12-05T14:30:00+01:00"
    assert parse_when("14h30", PARIS, day).hour == 14
    assert parse_when("2026-07-01 09:05", PARIS, day).isoformat() == "2026-07-01T09:05:00+02:00"
