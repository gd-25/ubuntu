/* eslint-disable react-hooks/immutability -- writes to Reanimated shared
   values (.value) inside gesture worklets are how the library normally
   works; the React Compiler already skips this component. */
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { useEffect } from 'react';
import { StyleSheet } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { MAGNET_SPOTS, MAP_H, MAP_W, SLOTS, ZONE_RECTS } from '@/lib/house';
import type { Person, Space } from '@/lib/types';

/** Very tight snap: ~150 ms, almost no overshoot of the target. */
const SPRING = { damping: 32, stiffness: 900, overshootClamping: true };

/** Radius (map units) within which a point gently pulls the avatar. */
const MAGNET_RADIUS = 15;
/** Snap strength at the point's center (0 = none, 1 = stuck). */
const MAGNET_PULL = 0.55;
/** Radius within which "passing near a point" triggers the haptic. */
const HAPTIC_RADIUS = 11;

/** Zone containing the point (x, y); worklet version of spaceAt. */
function zoneAt(x: number, y: number): Space {
  'worklet';
  for (const { space, rect } of ZONE_RECTS) {
    if (x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h) return space;
  }
  return 'salon';
}

/** Small haptic tick when passing near a grid point. */
function hapticTick() {
  Haptics.selectionAsync().catch(() => {});
}

/** Resting positions of all avatars (shared between sprites). */
export type AvatarSpots = Record<Person, { x: number; y: number }>;

/** Radius (squared) below which two avatars are "on the same point". */
const OCCUPIED_R2 = 10 * 10;

/** Is the cell (cx, cy) free (no OTHER avatar on it)? */
function cellFree(spots: AvatarSpots, self: Person, cx: number, cy: number): boolean {
  'worklet';
  for (const p in spots) {
    if (p === self) continue;
    const o = spots[p as Person];
    if ((o.x - cx) * (o.x - cx) + (o.y - cy) * (o.y - cy) < OCCUPIED_R2) return false;
  }
  return true;
}

/** Closest FREE snap point to (x, y), or null if none. */
function nearestFreeSpot(
  spots: AvatarSpots,
  self: Person,
  x: number,
  y: number
): { x: number; y: number; d: number } | null {
  'worklet';
  let best: { x: number; y: number; d: number } | null = null;
  for (const s of MAGNET_SPOTS) {
    if (!cellFree(spots, self, s.x, s.y)) continue;
    const d = (s.x - x) * (s.x - x) + (s.y - y) * (s.y - y);
    if (!best || d < best.d) best = { x: s.x, y: s.y, d };
  }
  return best;
}

/**
 * An avatar that can be moved on the map. Internal coordinates are in map
 * units, `scale` converts to screen pixels. During the drag, each
 * usable cell has a slightly magnetic point (haptic tick when passing);
 * when dropped on the grid, the avatar stays on the closest point. Off
 * the grid (outside, landing), it moves to its zone's anchor.
 */
export function AvatarSprite({
  person,
  source,
  space,
  scale,
  width,
  height,
  zIndex,
  spots,
  onDropped,
  onHoverSpace,
  onDragChange,
  onTap,
}: {
  person: Person;
  source: number;
  /** Current zone (synced state). */
  space: Space;
  scale: number;
  /** Displayed size, in map units. */
  width: number;
  height: number;
  zIndex: number;
  /** Resting positions of all avatars; avoids two avatars on the same point. */
  spots: SharedValue<AvatarSpots>;
  onDropped: (person: Person, space: Space, x: number, y: number) => void;
  onHoverSpace: (space: Space | null) => void;
  onDragChange?: (dragging: boolean) => void;
  onTap?: () => void;
}) {
  const x = useSharedValue(SLOTS[space][person].x);
  const y = useSharedValue(SLOTS[space][person].y);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const dragging = useSharedValue(false);
  const hover = useSharedValue<Space | ''>('');
  const nearCell = useSharedValue('');
  /** Zone of the last drop on a point: the zone effect must not
      snap it back to the anchor (the avatar stays on its point). */
  const keepCellFor = useSharedValue<Space | ''>('');
  const bob = useSharedValue(0);

  // Pixel breathing: small permanent up-and-down motion.
  useEffect(() => {
    bob.value = withRepeat(
      withTiming(1, { duration: 700, easing: Easing.inOut(Easing.quad) }),
      -1,
      true
    );
  }, [bob]);

  // Zone change (local or realtime): spring to the anchor, unless
  // the avatar was just dropped on a point of this zone.
  useEffect(() => {
    if (keepCellFor.value === space) {
      keepCellFor.value = '';
      return;
    }
    keepCellFor.value = '';
    const slot = SLOTS[space][person];
    x.value = withSpring(slot.x, SPRING);
    y.value = withSpring(slot.y, SPRING);
    spots.value = { ...spots.value, [person]: { x: slot.x, y: slot.y } };
  }, [space, person, x, y, keepCellFor, spots]);

  const pan = Gesture.Pan()
    .minDistance(6)
    .onStart(() => {
      dragging.value = true;
      startX.value = x.value;
      startY.value = y.value;
      hover.value = '';
      nearCell.value = '';
      if (onDragChange) runOnJS(onDragChange)(true);
    })
    .onUpdate((e) => {
      const nx = Math.min(Math.max(startX.value + e.translationX / scale, 14), MAP_W - 14);
      const ny = Math.min(Math.max(startY.value + e.translationY / scale, 20), MAP_H - 20);

      // Closest free snap point to the finger.
      const spot = nearestFreeSpot(spots.value, person, nx, ny);
      const d = spot ? Math.sqrt(spot.d) : Number.MAX_VALUE;
      if (spot && d < MAGNET_RADIUS) {
        // Soft snap: the closer to the point, the stronger the pull.
        const t = (1 - d / MAGNET_RADIUS) * MAGNET_PULL;
        x.value = nx + (spot.x - nx) * t;
        y.value = ny + (spot.y - ny) * t;
        const key = `${spot.x},${spot.y}`;
        if (d < HAPTIC_RADIUS && nearCell.value !== key) {
          nearCell.value = key;
          runOnJS(hapticTick)();
        }
      } else {
        x.value = nx;
        y.value = ny;
      }

      const zone = zoneAt(x.value, y.value);
      if (zone !== hover.value) {
        hover.value = zone;
        runOnJS(onHoverSpace)(zone);
      }
    })
    .onEnd(() => {
      // The avatar stays on the closest FREE point (never two
      // avatars on the same point); the points cover the whole map,
      // forest and landing included.
      const spot = nearestFreeSpot(spots.value, person, x.value, y.value);
      if (spot) {
        x.value = withSpring(spot.x, SPRING);
        y.value = withSpring(spot.y, SPRING);
        spots.value = { ...spots.value, [person]: { x: spot.x, y: spot.y } };
        const zone = zoneAt(spot.x, spot.y);
        keepCellFor.value = zone;
        runOnJS(onDropped)(person, zone, spot.x, spot.y);
        return;
      }
      // Unlikely (all points taken): zone anchor.
      const zone = zoneAt(x.value, y.value);
      const slot = SLOTS[zone][person];
      x.value = withSpring(slot.x, SPRING);
      y.value = withSpring(slot.y, SPRING);
      spots.value = { ...spots.value, [person]: { x: slot.x, y: slot.y } };
      runOnJS(onDropped)(person, zone, slot.x, slot.y);
    })
    .onFinalize(() => {
      dragging.value = false;
      hover.value = '';
      runOnJS(onHoverSpace)(null);
      if (onDragChange) runOnJS(onDragChange)(false);
    });

  const tap = Gesture.Tap()
    .maxDuration(300)
    .onEnd(() => {
      if (onTap) runOnJS(onTap)();
    });

  const gesture = onTap ? Gesture.Exclusive(pan, tap) : pan;

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: x.value * scale - (width * scale) / 2 },
      { translateY: y.value * scale - (height * scale) / 2 - bob.value * 2 },
      { scale: withTiming(dragging.value ? 1.18 : 1, { duration: 120 }) },
    ],
    zIndex: dragging.value ? 100 : zIndex,
  }));

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        style={[
          styles.sprite,
          { width: width * scale, height: height * scale },
          animatedStyle,
        ]}>
        <Image source={source} style={styles.image} contentFit="contain" />
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  sprite: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  image: {
    width: '100%',
    height: '100%',
  },
});
