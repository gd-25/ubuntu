import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Text } from '@/components/text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/**
 * The home screen as a work tool: three buttons in the green space above
 * the forest. DODO starts a night session (noises logged, no video), GARDE
 * logs a dog-sitting, SOLO starts an alone session (instant start). They
 * stay reachable while a session panel is minimised.
 */
export function ActionGrid({
  onNight,
  onCare,
  onSolo,
}: {
  onNight: () => void;
  onCare: () => void;
  onSolo: () => void;
}) {
  return (
    <Animated.View entering={FadeIn.duration(200)} style={styles.grid}>
      <View style={styles.row}>
        <ActionButton emoji="🌙" label="DODO" onPress={onNight} />
        <ActionButton emoji="🤝" label="GARDE" onPress={onCare} />
        <ActionButton emoji="🚪" label="SOLO" onPress={onSolo} />
      </View>
    </Animated.View>
  );
}

function ActionButton({
  emoji,
  label,
  onPress,
}: {
  emoji: string;
  label: string;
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
    gap: 8,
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
});
