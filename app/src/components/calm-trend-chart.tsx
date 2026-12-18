import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';

import { Text } from '@/components/text';
import { useTheme } from '@/hooks/use-theme';
import { calmTrend } from '@/lib/calm-trend';
import type { VocalEpisode } from '@/lib/types';

const HEIGHT = 64;
/** Room on the right for the end label ("87% ↗"). */
const LABEL_W = 58;
/** The y range is 50..100 %: below 50 the line sits on the floor. */
const Y_MIN = 50;
/** The "successful session" line (history: ≥ 90 % calm = green dot). */
const GOAL_PERCENT = 90;
const PAD_Y = 6;

/**
 * Live trend of the calm percentage, at the top of the session panel: one
 * line, no axis, the current value and its direction at the end of the line.
 * Tells whether the session is settling (rising) or slipping (falling).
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

  const plotW = Math.max(0, width - LABEL_W);
  const spanMs = Math.max(1, nowMs - startMs);
  const x = (offsetMs: number) => (offsetMs / spanMs) * plotW;
  const y = (percent: number) =>
    PAD_Y + (1 - (Math.max(Y_MIN, percent) - Y_MIN) / (100 - Y_MIN)) * (HEIGHT - 2 * PAD_Y);

  const last = curve[curve.length - 1] ?? null;
  const linePath =
    curve.length > 1
      ? curve
          .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.offsetMs).toFixed(1)},${y(p.percent).toFixed(1)}`)
          .join(' ')
      : null;
  const lineColor = last && last.percent < GOAL_PERCENT ? colors.danger : colors.success;
  // Direction over the last ~eighth of the session.
  const trend =
    curve.length > 6 ? last!.percent - curve[Math.max(0, curve.length - 7)].percent : 0;
  const arrow = trend > 0.5 ? '↗' : trend < -0.5 ? '↘' : '→';

  return (
    <View
      style={[styles.container, { backgroundColor: colors.cardAlt, borderColor: colors.border }]}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width - 4)}>
      {width > 0 ? (
        <Svg width={width} height={HEIGHT}>
          {/* 90 % goal line, dotted and recessive. */}
          <Line
            x1={0}
            x2={plotW}
            y1={y(GOAL_PERCENT)}
            y2={y(GOAL_PERCENT)}
            stroke={colors.textSecondary}
            strokeOpacity={0.6}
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
          {last ? (
            <Circle cx={x(last.offsetMs)} cy={y(last.percent)} r={4} fill={lineColor} />
          ) : null}
        </Svg>
      ) : null}
      {last && width > 0 ? (
        <Text
          style={[
            styles.value,
            {
              color: colors.text,
              left: plotW + 8,
              top: Math.min(HEIGHT - 14, Math.max(2, y(last.percent) - 7)),
            },
          ]}>
          {Math.round(last.percent)}% {curve.length > 1 ? arrow : ''}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    height: HEIGHT + 4,
    borderWidth: 2,
    borderRadius: 2,
    justifyContent: 'center',
  },
  value: {
    position: 'absolute',
    fontSize: 10,
    fontVariant: ['tabular-nums'],
  },
});
