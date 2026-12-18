import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Line, Path, Rect } from 'react-native-svg';

import { Text } from '@/components/text';
import { useTheme } from '@/hooks/use-theme';
import { calmTrend } from '@/lib/calm-trend';
import type { VocalEpisode } from '@/lib/types';

const HEIGHT = 56;
/** Room for the "100" / "50" axis labels on the left. */
const AXIS_W = 22;
/** The y axis shows 50..100 %: below 50 the line sits on the floor. */
const Y_MIN = 50;
/** The "successful session" line (history: ≥ 90 % calm = green dot). */
const GOAL_PERCENT = 90;

/**
 * Live trend of the calm percentage, between the episode timeline and the
 * stats of the session panel: one line, its value at the right end. Tells
 * whether the session is settling (rising) or slipping (falling).
 */
export function CalmTrendChart({
  episodes,
  sessionStart,
  nowMs,
}: {
  /** Active (non-dismissed) episodes. */
  episodes: VocalEpisode[];
  sessionStart: string;
  nowMs: number;
}) {
  const colors = useTheme();
  const [width, setWidth] = useState(0);
  const startMs = new Date(sessionStart).getTime();

  // A sample every ~2 % of the width: recomputed each second, cheap.
  const curve = useMemo(
    () => calmTrend(episodes, startMs, nowMs, 48),
    [episodes, startMs, nowMs]
  );

  const plotW = Math.max(0, width - AXIS_W);
  const spanMs = Math.max(1, nowMs - startMs);
  const x = (offsetMs: number) => AXIS_W + (offsetMs / spanMs) * plotW;
  const y = (percent: number) =>
    2 + (1 - (Math.max(Y_MIN, percent) - Y_MIN) / (100 - Y_MIN)) * (HEIGHT - 4);

  const linePath =
    curve.length > 1
      ? curve.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.offsetMs).toFixed(1)},${y(p.percent).toFixed(1)}`).join(' ')
      : null;
  const last = curve[curve.length - 1] ?? null;
  const lineColor = last && last.percent < GOAL_PERCENT ? colors.danger : colors.success;
  const trend =
    curve.length > 6 ? last!.percent - curve[Math.max(0, curve.length - 7)].percent : 0;
  const trendLabel = trend > 0.5 ? '↗ EN HAUSSE' : trend < -0.5 ? '↘ EN BAISSE' : '→ STABLE';

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={[styles.label, { color: colors.textSecondary }]}>CALME AU FIL DU TEMPS</Text>
        {last ? (
          <Text style={[styles.label, { color: colors.text }]}>
            {Math.round(last.percent)}% · {trendLabel}
          </Text>
        ) : null}
      </View>
      <View style={{ height: HEIGHT }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        {width > 0 ? (
          <Svg width={width} height={HEIGHT}>
            <Rect
              x={AXIS_W}
              y={0}
              width={plotW}
              height={HEIGHT}
              fill={colors.cardAlt}
              stroke={colors.border}
              strokeWidth={1}
            />
            {/* 90 % goal line, dotted and recessive. */}
            <Line
              x1={AXIS_W}
              x2={width}
              y1={y(GOAL_PERCENT)}
              y2={y(GOAL_PERCENT)}
              stroke={colors.textSecondary}
              strokeWidth={1}
              strokeDasharray="3,3"
            />
            {linePath ? (
              <Path
                d={linePath}
                stroke={lineColor}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                fill="none"
              />
            ) : null}
          </Svg>
        ) : null}
        <Text style={[styles.axis, { top: 0, color: colors.textSecondary }]}>100</Text>
        <Text style={[styles.axis, { top: y(GOAL_PERCENT) - 4, color: colors.textSecondary }]}>
          90
        </Text>
        <Text style={[styles.axis, { bottom: 0, color: colors.textSecondary }]}>50</Text>
      </View>
      {curve.length <= 1 ? (
        <Text style={[styles.label, { color: colors.textSecondary }]}>
          LA COURBE DÉMARRE APRÈS 1 MIN
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 4,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  label: {
    fontSize: 6,
  },
  axis: {
    position: 'absolute',
    left: 0,
    fontSize: 5.5,
  },
});
