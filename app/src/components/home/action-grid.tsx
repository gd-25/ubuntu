import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Text } from '@/components/text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { Goals } from '@/lib/goals';

/**
 * The home screen as a work tool: two buttons in the green space above
 * the forest. DODO starts a night session (noises logged, no video), SOLO
 * an alone session (instant start).
 */
export function ActionGrid({
  onSolo,
  onNight,
  todaySoloMinutes,
  goals,
}: {
  onSolo: () => void;
  onNight: () => void;
  /** Alone minutes accumulated today. */
  todaySoloMinutes: number;
  /** Daily goals (configurable in Settings). */
  goals: Goals;
}) {
  return (
    <Animated.View entering={FadeIn.duration(200)} style={styles.grid}>
      <View style={styles.row}>
        <ActionButton emoji="🌙" label="DODO" badge="SANS VIDÉO" onPress={onNight} />
        <ActionButton
          emoji="🚪"
          label="SOLO"
          badge={`${todaySoloMinutes}/${goals.soloMinutes} MIN`}
          badgeDone={todaySoloMinutes >= goals.soloMinutes}
          onPress={onSolo}
        />
      </View>
    </Animated.View>
  );
}

function ActionButton({
  emoji,
  label,
  badge,
  badgeDone,
  onPress,
}: {
  emoji: string;
  label: string;
  badge?: string;
  badgeDone?: boolean;
  onPress: () => void;
}) {
  const colors = useTheme();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: colors.card,
          borderColor: colors.border,
          boxShadow: pressed ? 'none' : `3px 3px 0px 0px ${colors.border}`,
          transform: pressed ? [{ translateX: 2 }, { translateY: 2 }] : [],
        },
      ]}>
      <Text style={styles.buttonEmoji}>{emoji}</Text>
      <Text
        style={[styles.buttonText, { color: colors.text }]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.7}>
        {label}
      </Text>
      {badge ? (
        <Text style={[styles.badge, { color: badgeDone ? colors.success : colors.textSecondary }]}>
          {badge}
        </Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  grid: {
    gap: Spacing.sm,
  },
  row: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  button: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderWidth: 3,
    borderRadius: 2,
    paddingVertical: 14,
    paddingHorizontal: 2,
  },
  buttonEmoji: {
    fontSize: 22,
  },
  buttonText: {
    fontSize: 9,
  },
  badge: {
    fontSize: 6.5,
  },
});
