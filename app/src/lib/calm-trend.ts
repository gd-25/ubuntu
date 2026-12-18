/**
 * Calm percentage over the course of a session: at each instant t, the share
 * of [start, t] spent NOT vocalizing. The last point equals the percentage the
 * session panel shows, so the curve tells how that number got there (steady,
 * dropping, recovering).
 */

export interface CalmPoint {
  /** Milliseconds since the session start. */
  offsetMs: number;
  /** 0..100 */
  percent: number;
}

interface EpisodeRange {
  started_at: string;
  ended_at: string;
}

/**
 * Calm percentage of a running session right now: 100 × (1 − vocal / elapsed),
 * the number the session panel and the minimised badge show.
 */
export function calmPercentNow(episodes: EpisodeRange[], startMs: number, nowMs: number): number {
  const elapsedMs = Math.max(1000, nowMs - startMs);
  const vocalMs = episodes.reduce(
    (sum, e) => sum + Math.max(0, Date.parse(e.ended_at) - Date.parse(e.started_at)),
    0
  );
  return Math.max(0, Math.min(100, 100 * (1 - vocalMs / elapsedMs)));
}

/** The first minute swings from 0 to 100 on a single bark: it starts the curve. */
export const CALM_TREND_WARMUP_MS = 60_000;

/**
 * `points` evenly spaced samples from the end of the warm-up minute to `nowMs`
 * (fewer for a session shorter than that: one point at `nowMs`).
 */
export function calmTrend(
  episodes: EpisodeRange[],
  startMs: number,
  nowMs: number,
  points = 48
): CalmPoint[] {
  const spanMs = nowMs - startMs;
  if (spanMs <= 0) return [];
  const ranges = episodes
    .map((e) => [Date.parse(e.started_at), Date.parse(e.ended_at)] as const)
    .filter(([from, to]) => Number.isFinite(from) && Number.isFinite(to) && to > from);

  const firstMs = Math.min(CALM_TREND_WARMUP_MS, spanMs);
  const count = spanMs <= CALM_TREND_WARMUP_MS ? 1 : Math.max(2, points);
  const result: CalmPoint[] = [];
  for (let i = 0; i < count; i++) {
    const offsetMs =
      count === 1 ? spanMs : firstMs + ((spanMs - firstMs) * i) / (count - 1);
    const at = startMs + offsetMs;
    let vocalMs = 0;
    for (const [from, to] of ranges) {
      const overlap = Math.min(to, at) - Math.max(from, startMs);
      if (overlap > 0) vocalMs += overlap;
    }
    const percent = Math.max(0, Math.min(100, 100 * (1 - vocalMs / offsetMs)));
    result.push({ offsetMs, percent });
  }
  return result;
}
