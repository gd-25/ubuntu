import { memo } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';

import { MAP_H, MAP_W, type Spot } from '@/lib/house';

/**
 * Very discreet small dots on the map's snap points, shown
 * during a drag. The list depends on what is moved: all points
 * for an avatar (outdoor included), the allowed indoor points
 * for the mat and the bed.
 */
export const GridDots = memo(function GridDots({ night, spots }: { night: boolean; spots: Spot[] }) {
  const fill = night ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.18)';
  return (
    <Animated.View
      pointerEvents="none"
      entering={FadeIn.duration(150)}
      exiting={FadeOut.duration(150)}
      style={StyleSheet.absoluteFill}>
      <Svg width="100%" height="100%" viewBox={`0 0 ${MAP_W} ${MAP_H}`}>
        {spots.map((s) => (
          <Circle key={`${s.x},${s.y}`} cx={s.x} cy={s.y} r={2} fill={fill} />
        ))}
      </Svg>
    </Animated.View>
  );
});
