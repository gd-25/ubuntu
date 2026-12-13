/**
 * Time mapping of the vocalization timeline.
 *
 * "Octave" scale (live panel): the last minute takes the right half
 * of the track (linear), then each doubling of age
 * (1-2 min, 2-4, 4-8…) takes an equal-width band in the left
 * half. The present moves pixel by pixel, the past compresses without
 * disappearing: a 4 h session only has 8 octaves.
 */

const LAST_MINUTE_MS = 60_000;

/** Number of octaves needed to cover `spanMs` (at least 1). */
export function octaveCount(spanMs: number): number {
  if (spanMs <= LAST_MINUTE_MS) return 1;
  return Math.max(1, Math.ceil(Math.log2(spanMs / LAST_MINUTE_MS)));
}

/**
 * x position (0..width) of a moment `ageMs` old relative to the track's
 * right edge. Sessions ≤ 2 min: everything fits in a simple linear
 * scale (octaves add nothing).
 */
export function octaveX(ageMs: number, spanMs: number, width: number): number {
  const age = Math.min(Math.max(ageMs, 0), spanMs);
  if (spanMs <= 2 * LAST_MINUTE_MS) {
    return width - (age / Math.max(spanMs, 1000)) * width;
  }
  const half = width / 2;
  if (age <= LAST_MINUTE_MS) {
    return width - (age / LAST_MINUTE_MS) * half;
  }
  const octaves = octaveCount(spanMs);
  const k = Math.log2(age / LAST_MINUTE_MS); // 0..octaves
  return Math.max(0, half - (k / octaves) * half);
}

/** Ages (ms) of the octave boundaries to mark: 1, 2, 4, 8… min. */
export function octaveBoundaries(spanMs: number): number[] {
  if (spanMs <= 2 * LAST_MINUTE_MS) return [];
  const boundaries: number[] = [];
  for (let age = LAST_MINUTE_MS; age < spanMs; age *= 2) boundaries.push(age);
  return boundaries;
}

/**
 * Relative height (0..1) of a segment from its volume (peak_rms 0..1).
 * Log scale between ~0.003 (quiet whine) and 0.08 (loud bark);
 * same reference points as formatVolume(). Without a measurement (manual episode): 0.55.
 */
export function volumeFraction(peakRms: number | null | undefined): number {
  if (peakRms == null || peakRms <= 0) return 0.55;
  const MIN_RMS = 0.003;
  const MAX_RMS = 0.08;
  const t = Math.log(peakRms / MIN_RMS) / Math.log(MAX_RMS / MIN_RMS);
  return Math.min(1, Math.max(0.18, 0.18 + 0.82 * t));
}
