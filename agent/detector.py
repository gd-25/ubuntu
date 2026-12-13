"""Dog vocalization detection from audio windows.

Two responsibilities:
- YamnetClassifier: classifies an audio window (16 kHz mono float32) with
  YAMNet and returns the "dog" confidence, the per-family scores
  (bark/howl/whine), the dog-specific evidence and the score of the
  "impostor" classes (bird/squeak: the camera's rotation motor).
- EpisodeTracker: hysteresis state machine turning the stream of classified
  windows into LIVE episodes: an `open` event as soon as vocalizing starts
  (~2-3 s), regular `update`s while it lasts, a `close` when it ends, and a
  `discard` if the episode was too short. A restart < merge_gap reopens the
  same episode (same id → same database row).

EpisodeTracker is pure Python with no ML dependency: it is the part covered
by the unit tests (tests/test_detector.py).
"""

from __future__ import annotations

import csv
import logging
import uuid
from collections import deque
from dataclasses import dataclass, field

log = logging.getLogger("ubuntu.detector")

# Length of a YAMNet window (~15600 samples at 16 kHz).
WINDOW_DURATION = 0.975
# Offset between two consecutive windows.
HOP_DURATION = 0.5

# Target AudioSet classes, grouped into families.
FAMILY_CLASSES = {
    "bark": ("Bark", "Bow-wow", "Yip"),
    "howl": ("Howl",),
    "whine": ("Whimper (dog)", "Growling"),
}
# Classes that count for detection (positive/negative) without voting for a
# family. The generic "Animal"/"Domestic animals, pets" classes are here
# because degraded vocalizations (8 kHz microphone, distance) make YAMNet
# hesitate between puppy/cat/bird, but "dog home alone" means every animal
# sound is the dog.
EXTRA_TARGET_CLASSES = ("Dog", "Animal", "Domestic animals, pets")

# Classes carrying real "dog" evidence (not the generic Animal/… ones).
DOG_EVIDENCE_CLASSES = (
    "Bark", "Bow-wow", "Yip", "Howl", "Whimper (dog)", "Growling", "Dog",
)
# The camera's rotation motor squeaks like a bird: YAMNet classifies it as
# Bird/Chirp/Squeak with a very high score, and the generic "Animal" class
# follows, hence false positives. A window is vetoed when these classes
# clearly dominate any dog evidence (calibrated on the clips dismissed in the
# app + ground truth from video motion, 2026-08-14: 11/15 rotation clips
# removed, 0 real episode lost).
VETO_CLASSES = (
    "Bird",
    "Bird vocalization, bird call, bird song",
    "Chirp, tweet",
    "Squeak",
    "Wild animals",
)
VETO_RATIO = 2.0
VETO_FLOOR = 0.5

# "Something happened" threshold for capturing OTHER NOISES (everything
# YAMNet did not keep as a vocalization). Deliberately low: the faint whines
# we miss today are barely above the apartment's background noise.
# Calibrated live on 2026-08-16: at 0.0015 the room's background (~0.0016)
# triggered on its own.
NOISE_RMS = 0.002


@dataclass
class WindowResult:
    """Classification result for one audio window."""

    timestamp: float  # window start, UTC epoch (seconds)
    confidence: float  # max score over all target classes
    family_scores: dict[str, float]  # max score per family
    dog_score: float = 0.0  # max score of the dog-specific classes
    veto_score: float = 0.0  # max score of the bird/squeak classes
    rms: float = 0.0  # window RMS volume [0..1]
    top_label: str = ""  # best YAMNet class, all classes included

    @property
    def vetoed(self) -> bool:
        """Bird/squeak noise dominating any dog evidence (camera rotation)."""
        return self.veto_score > max(VETO_RATIO * self.dog_score, VETO_FLOOR)

    def is_positive(self, threshold: float) -> bool:
        return self.confidence >= threshold and not self.vetoed


@dataclass
class Episode:
    started_at: float  # UTC epoch
    ended_at: float  # UTC epoch
    kind: str  # 'bark' | 'howl' | 'whine'
    avg_confidence: float
    peak_confidence: float
    peak_rms: float = 0.0  # loudest volume during the episode

    @property
    def duration(self) -> float:
        return self.ended_at - self.started_at


@dataclass
class EpisodeEvent:
    """Live event to mirror in the database.

    - open    : the episode starts → INSERT (provisional ended_at)
    - update  : it goes on → PATCH (extension, possibly after a merge)
    - close   : it ends → final PATCH (may be followed by an update/close
                if a restart < merge_gap reopens it: same id, same row)
    - discard : too short → DELETE
    """

    action: str  # 'open' | 'update' | 'close' | 'discard'
    episode_id: str
    episode: Episode | None = None


@dataclass
class _PendingEpisode:
    """Episode being built (or closed but still mergeable)."""

    episode_id: str
    started_at: float
    ended_at: float
    family_votes: dict[str, int] = field(default_factory=dict)
    family_score_sums: dict[str, float] = field(default_factory=dict)
    conf_sum: float = 0.0
    conf_count: int = 0
    peak: float = 0.0
    peak_rms: float = 0.0
    last_emit: float = 0.0  # timestamp of the last emitted event (throttle)

    def add_window(self, w: WindowResult, window_duration: float) -> None:
        self.ended_at = max(self.ended_at, w.timestamp + window_duration)
        self.conf_sum += w.confidence
        self.conf_count += 1
        self.peak = max(self.peak, w.confidence)
        self.peak_rms = max(self.peak_rms, w.rms)
        if not w.family_scores:
            return
        best = max(w.family_scores, key=lambda k: w.family_scores[k])
        if w.family_scores[best] <= 0:
            return
        self.family_votes[best] = self.family_votes.get(best, 0) + 1
        for fam, score in w.family_scores.items():
            self.family_score_sums[fam] = self.family_score_sums.get(fam, 0.0) + score

    def to_episode(self) -> Episode:
        if self.family_votes:
            # Majority of votes, tie broken by the sum of scores.
            kind = max(
                self.family_votes,
                key=lambda f: (self.family_votes[f], self.family_score_sums.get(f, 0.0)),
            )
        else:
            kind = "bark"  # only the generic "Dog" class reacted
        avg = self.conf_sum / self.conf_count if self.conf_count else 0.0
        return Episode(
            started_at=self.started_at,
            ended_at=self.ended_at,
            kind=kind,
            avg_confidence=round(avg, 4),
            peak_confidence=round(self.peak, 4),
            peak_rms=round(self.peak_rms, 5),
        )


class EpisodeTracker:
    """Window-by-window hysteresis → live episode events.

    - Switches to "vocalizing" when >= `enter_votes` of the last
      `enter_window` windows are positive (default: 3 out of 5) → immediate
      `open` event.
    - While it lasts: an `update` at most every `update_interval` seconds.
    - Back to "calm" after >= `exit_negatives` consecutive negative windows
      (default: 8, i.e. ~4 s with a 0.5 s hop) → `close` event.
    - Episodes shorter than `min_duration` (1 s): `discard`.
    - A restart < `merge_gap` (5 s) after a `close` REOPENS the same episode
      (same id): the database row is simply extended, never duplicated.
    """

    def __init__(
        self,
        threshold: float = 0.3,
        enter_votes: int = 3,
        enter_window: int = 5,
        exit_negatives: int = 8,
        min_duration: float = 1.0,
        merge_gap: float = 5.0,
        window_duration: float = WINDOW_DURATION,
        update_interval: float = 2.0,
    ):
        self.threshold = threshold
        self.enter_votes = enter_votes
        self.exit_negatives = exit_negatives
        self.min_duration = min_duration
        self.merge_gap = merge_gap
        self.window_duration = window_duration
        self.update_interval = update_interval

        self._recent: deque[tuple[WindowResult, bool]] = deque(maxlen=enter_window)
        self._vocal = False
        self._current: _PendingEpisode | None = None
        self._negatives = 0
        self._pending: _PendingEpisode | None = None  # closed, still mergeable

    @property
    def is_vocal(self) -> bool:
        return self._vocal

    def push(self, window: WindowResult) -> list[EpisodeEvent]:
        """Ingest a classified window; return the events to mirror."""
        events: list[EpisodeEvent] = []
        positive = window.is_positive(self.threshold)
        self._recent.append((window, positive))

        if self._vocal:
            self._push_vocal(window, positive, events)
        else:
            self._push_calm(events)

        self._expire_pending(window.timestamp)
        return events

    def _push_calm(self, events: list[EpisodeEvent]) -> None:
        positives = [w for w, pos in self._recent if pos]
        if len(positives) < self.enter_votes:
            return
        self._vocal = True
        self._negatives = 0
        first = positives[0]

        if (
            self._pending is not None
            and first.timestamp - self._pending.ended_at < self.merge_gap
        ):
            # Quick restart: reopen the previous episode (same row).
            self._current, self._pending = self._pending, None
            for w, pos in self._recent:
                if pos:
                    self._current.add_window(w, self.window_duration)
            self._current.last_emit = first.timestamp
            events.append(
                EpisodeEvent("update", self._current.episode_id, self._current.to_episode())
            )
            return

        self._pending = None
        self._current = _PendingEpisode(
            episode_id=str(uuid.uuid4()),
            started_at=first.timestamp,
            ended_at=first.timestamp,
        )
        for w, pos in self._recent:
            if pos:
                self._current.add_window(w, self.window_duration)
        self._current.last_emit = first.timestamp
        events.append(
            EpisodeEvent("open", self._current.episode_id, self._current.to_episode())
        )

    def _push_vocal(
        self, window: WindowResult, positive: bool, events: list[EpisodeEvent]
    ) -> None:
        assert self._current is not None
        if positive:
            self._negatives = 0
            self._current.add_window(window, self.window_duration)
            if window.timestamp - self._current.last_emit >= self.update_interval:
                self._current.last_emit = window.timestamp
                events.append(
                    EpisodeEvent(
                        "update", self._current.episode_id, self._current.to_episode()
                    )
                )
            return
        self._negatives += 1
        if self._negatives < self.exit_negatives:
            return
        self._close_current(events)

    def _close_current(self, events: list[EpisodeEvent]) -> None:
        candidate, self._current = self._current, None
        self._vocal = False
        self._negatives = 0
        self._recent.clear()
        assert candidate is not None

        if candidate.ended_at - candidate.started_at < self.min_duration:
            log.debug("episode < %.1fs discarded", self.min_duration)
            events.append(EpisodeEvent("discard", candidate.episode_id))
            return

        events.append(
            EpisodeEvent("close", candidate.episode_id, candidate.to_episode())
        )
        self._pending = candidate  # still mergeable during merge_gap

    def _expire_pending(self, now: float) -> None:
        if self._pending is None or self._vocal:
            return
        if now - self._pending.ended_at >= self.merge_gap:
            self._pending = None  # the database row is already up to date

    def poll(self, now: float) -> list[EpisodeEvent]:
        """Call periodically even without audio (expires the merge window)."""
        self._expire_pending(now)
        return []

    def flush(self) -> list[EpisodeEvent]:
        """Close and emit everything (agent shutdown or stream lost)."""
        events: list[EpisodeEvent] = []
        if self._current is not None:
            self._close_current(events)
        self._pending = None
        return events


@dataclass
class Noise:
    """A noise heard during a session, detected as a vocalization or not."""

    noise_id: str
    started_at: float
    ended_at: float
    peak_rms: float = 0.0
    top_label: str = ""
    dog_score: float = 0.0
    # True if a vocalization episode covered this noise: it is already shown
    # in the timeline, no need for another "other noise".
    covered: bool = False

    @property
    def duration(self) -> float:
        return self.ended_at - self.started_at


class NoiseTracker:
    """Splits the stream into "noises" on volume alone.

    Independent of YAMNet and its threshold: as soon as the RMS goes above
    `rms_threshold`, a noise opens; it closes after `exit_negatives` windows
    below the threshold. Noises covered by a detected episode are marked
    (`covered`) and dropped by the caller; only the "other noises" remain,
    candidates for a manual promotion to whine.
    """

    def __init__(
        self,
        rms_threshold: float = NOISE_RMS,
        # ~5 s of calm to close: two close noises give ONE clip rather than
        # ten (measured live: 4 clips/min with 3 s).
        exit_negatives: int = 10,
        # A whine lasts at least a second; below that it's a click, a step,
        # a window artifact.
        min_duration: float = 1.0,
        max_duration: float = 45.0,
        window_duration: float = WINDOW_DURATION,
    ):
        self.rms_threshold = rms_threshold
        self.exit_negatives = exit_negatives
        self.min_duration = min_duration
        self.max_duration = max_duration
        self.window_duration = window_duration
        self._current: Noise | None = None
        self._negatives = 0

    def push(self, window: WindowResult, covered: bool = False) -> list[Noise]:
        """Ingest a window; return the noises that just closed.

        `covered`: this window belongs to an already detected vocalization
        episode. The marking happens BEFORE any closing: a noise closes
        earlier than the episode containing it (fewer negative windows to
        exit), so it would otherwise be released as an "other noise".
        """
        closed: list[Noise] = []
        if covered and self._current is not None:
            self._current.covered = True
        if window.rms >= self.rms_threshold:
            self._negatives = 0
            if self._current is None:
                self._current = Noise(
                    noise_id=str(uuid.uuid4()),
                    started_at=window.timestamp,
                    ended_at=window.timestamp + self.window_duration,
                )
            noise = self._current
            noise.ended_at = max(noise.ended_at, window.timestamp + self.window_duration)
            noise.peak_rms = max(noise.peak_rms, window.rms)
            noise.dog_score = max(noise.dog_score, window.dog_score)
            if window.top_label and window.rms >= noise.peak_rms:
                noise.top_label = window.top_label
            # A continuous noise (vacuum cleaner, works) must not produce an
            # hour-long clip: cut it into pieces.
            if noise.duration >= self.max_duration:
                closed.extend(self._close())
            return closed

        self._negatives += 1
        if self._current is not None and self._negatives >= self.exit_negatives:
            closed.extend(self._close())
        return closed

    def _close(self) -> list[Noise]:
        noise, self._current = self._current, None
        self._negatives = 0
        if noise is None or noise.duration < self.min_duration:
            return []
        return [noise]

    def flush(self) -> list[Noise]:
        return self._close()


class YamnetClassifier:
    """Wrapper around the YAMNet TFLite model.

    Lazy import of tflite_runtime (or tensorflow as a fallback) so that
    detector.py stays importable without the ML dependency (tests, --help…).
    """

    def __init__(self, model_path: str, class_map_path: str):
        import numpy as np

        self._np = np
        self._interpreter = self._load_interpreter(model_path)
        self._class_indices, self._class_names = self._load_class_map(class_map_path)

        input_details = self._interpreter.get_input_details()[0]
        self._input_index = input_details["index"]
        n_samples = int(WINDOW_DURATION * 16000)  # 15600
        self._interpreter.resize_tensor_input(self._input_index, [n_samples])
        self._interpreter.allocate_tensors()
        self._scores_index = self._interpreter.get_output_details()[0]["index"]

    @staticmethod
    def _load_interpreter(model_path: str):
        try:
            from tflite_runtime.interpreter import Interpreter
        except ImportError:
            try:
                # Successor of tflite-runtime (wheels for Python 3.12+ and macOS).
                from ai_edge_litert.interpreter import Interpreter
            except ImportError:
                try:
                    import tensorflow as tf

                    Interpreter = tf.lite.Interpreter  # lazy module: no from-import
                except ImportError as exc:
                    raise RuntimeError(
                        "No TFLite interpreter installed. "
                        "pip install tflite-runtime (or ai-edge-litert, or tensorflow)."
                    ) from exc
        return Interpreter(model_path=model_path)

    @staticmethod
    def _load_class_map(class_map_path: str) -> tuple[dict[str, list[int]], list[str]]:
        """Return ({family|_extra|_dog|_veto: [indices]}, names by index)."""
        name_to_index: dict[str, int] = {}
        with open(class_map_path, newline="", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                name_to_index[row["display_name"]] = int(row["index"])
        # `names_by_index` and not `names`: the loop below reuses that name
        # for the classes of a group (we would return VETO_CLASSES…).
        names_by_index = [""] * (max(name_to_index.values(), default=-1) + 1)
        for name, index in name_to_index.items():
            names_by_index[index] = name

        groups: dict[str, tuple[str, ...]] = {
            **FAMILY_CLASSES,
            "_extra": EXTRA_TARGET_CLASSES,
            "_dog": DOG_EVIDENCE_CLASSES,
            "_veto": VETO_CLASSES,
        }
        indices: dict[str, list[int]] = {}
        missing: list[str] = []
        for group, names in groups.items():
            indices[group] = []
            for name in names:
                if name in name_to_index:
                    indices[group].append(name_to_index[name])
                else:
                    missing.append(name)
        if missing:
            raise RuntimeError(
                f"Classes missing from {class_map_path}: {missing}. "
                "Check that the file really is yamnet_class_map.csv."
            )
        return indices, names_by_index

    def classify(self, waveform) -> tuple[float, dict[str, float], float, float, str]:
        """waveform: np.ndarray float32 [-1, 1], 15600 samples at 16 kHz.

        Returns (max confidence over the target classes, max score per
        family, dog-specific evidence, score of the bird/squeak classes, name
        of the best-scoring class across all classes).
        """
        np = self._np
        self._interpreter.set_tensor(self._input_index, waveform.astype(np.float32))
        self._interpreter.invoke()
        scores = self._interpreter.get_tensor(self._scores_index)
        frame_max = scores.max(axis=0)  # max over the model's internal frames

        family_scores = {
            family: float(frame_max[idx].max()) if idx else 0.0
            for family, idx in self._class_indices.items()
            if family in FAMILY_CLASSES
        }
        target_indices = [
            i
            for group in (*FAMILY_CLASSES, "_extra")
            for i in self._class_indices[group]
        ]
        confidence = float(frame_max[target_indices].max())
        dog_score = float(frame_max[self._class_indices["_dog"]].max())
        veto_score = float(frame_max[self._class_indices["_veto"]].max())
        top_index = int(frame_max.argmax())
        top_label = (
            self._class_names[top_index] if top_index < len(self._class_names) else ""
        )
        return confidence, family_scores, dog_score, veto_score, top_label
