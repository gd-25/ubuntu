import { calmTrend } from '../calm-trend';
import { formatHoursMinutes } from '../format';

const MIN = 60_000;
const START = Date.parse('2026-12-18T10:00:00Z');
const at = (ms: number) => new Date(START + ms).toISOString();

describe('calmTrend', () => {
  it('stays at 100 with no episode', () => {
    const curve = calmTrend([], START, START + 30 * MIN, 10);
    expect(curve).toHaveLength(10);
    expect(curve.every((p) => p.percent === 100)).toBe(true);
  });

  it('starts after the warm-up minute and ends now', () => {
    const curve = calmTrend([], START, START + 30 * MIN, 10);
    expect(curve[0].offsetMs).toBe(MIN);
    expect(curve[curve.length - 1].offsetMs).toBe(30 * MIN);
  });

  it('ends on the overall calm percentage', () => {
    // 3 minutes of vocalizing over 30 minutes = 90 %.
    const episodes = [
      { started_at: at(5 * MIN), ended_at: at(6 * MIN) },
      { started_at: at(20 * MIN), ended_at: at(22 * MIN) },
    ];
    const curve = calmTrend(episodes, START, START + 30 * MIN);
    expect(curve[curve.length - 1].percent).toBeCloseTo(90);
  });

  it('counts only the part of a running episode before each sample', () => {
    // 2 minutes, a whine from 1:00 to 3:00 still running at 2:00 → 50 %.
    const curve = calmTrend([{ started_at: at(MIN), ended_at: at(3 * MIN) }], START, START + 2 * MIN, 2);
    expect(curve[1].percent).toBeCloseTo(50);
  });

  it('returns a single point for a session under a minute', () => {
    const curve = calmTrend([], START, START + 20_000);
    expect(curve).toEqual([{ offsetMs: 20_000, percent: 100 }]);
  });

  it('returns nothing before the start', () => {
    expect(calmTrend([], START, START)).toEqual([]);
  });
});

describe('formatHoursMinutes', () => {
  it('formats the minimised badge duration', () => {
    expect(formatHoursMinutes(2 * 3600 + 3 * 60 + 59)).toBe('2H03');
    expect(formatHoursMinutes(12 * 60)).toBe('0H12');
    expect(formatHoursMinutes(-5)).toBe('0H00');
  });
});
