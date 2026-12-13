import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Text } from '@/components/text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { Goals } from '@/lib/goals';

/**
 * The home screen as a work tool: the SOLO button (instant start
 * of an alone session) and the everyday actions,
 * in the green space above the forest (5 + 3 buttons).
 */
export function ActionGrid({
  onSolo,
  onFeed,
  onOuting,
  onNight,
  onVelcro,
  onCues,
  onOverall,
  onCare,
  todayCues,
  todayOveralls,
  todaySoloMinutes,
  goals,
}: {
  onSolo: () => void;
  onFeed: () => void;
  onOuting: () => void;
  onNight: () => void;
  onVelcro: () => void;
  onCues: () => void;
  onOverall: () => void;
  onCare: () => void;
  todayCues: number;
  todayOveralls: number;
  /** Alone minutes accumulated today. */
  todaySoloMinutes: number;
  /** Daily goals (configurable in Settings). */
  goals: Goals;
}) {
  return (
    <Animated.View entering={FadeIn.duration(200)} style={styles.grid}>
      <View style={styles.row}>
        <ActionButton emoji="🍖" label="MANGER" onPress={onFeed} />
        <ActionButton emoji="🚶" label="SORTIE" onPress={onOuting} />
        <ActionButton emoji="🌙" label="DODO" onPress={onNight} />
        <ActionButton emoji="🍯" label="VELCRO" onPress={onVelcro} />
        <ActionButton emoji="🤝" label="GARDE" onPress={onCare} />
      </View>
      <View style={styles.row}>
        <ActionButton
          emoji="🔑"
          label="FAUX SIGN."
          badge={`${todayCues}/${goals.cues}`}
          badgeDone={todayCues >= goals.cues}
          onPress={onCues}
        />
        <ActionButton
          emoji="🎯"
          label="EXERCICE"
          badge={`${todayOveralls}/${goals.overalls}`}
          badgeDone={todayOveralls >= goals.overalls}
          onPress={onOverall}
        />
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
      {/* The font shrinks a bit if the label overflows (FAUX SIGNAUX with
          4 buttons per row). */}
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
    paddingVertical: 10,
    paddingHorizontal: 2,
  },
  buttonEmoji: {
    fontSize: 17,
  },
  buttonText: {
    fontSize: 6.5,
  },
  badge: {
    fontSize: 6.5,
  },
});
