import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { useTheme } from '@/hooks/use-theme';
import type { AgentStatus } from '@/lib/types';

export type AgentDisplayStatus = AgentStatus | 'stale' | 'unknown';

const LABELS: Record<AgentDisplayStatus, string> = {
  listening: 'À L’ÉCOUTE',
  camera_unreachable: 'CAMÉRA HS',
  offline: 'HORS LIGNE',
  stale: 'HORS LIGNE',
  unknown: 'INCONNU',
};

/**
 * Pixel badge: status square + uppercase label. With `label` and `onPress`
 * it doubles as the minimised session panel ("2H03 · 87%"): same badge,
 * the camera status stays in the square.
 */
export function StatusBadge({
  status,
  label,
  onPress,
}: {
  status: AgentDisplayStatus;
  label?: string;
  onPress?: () => void;
}) {
  const colors = useTheme();
  const dotColor =
    status === 'listening'
      ? colors.success
      : status === 'camera_unreachable'
        ? colors.warning
        : status === 'unknown'
          ? colors.textSecondary
          : colors.danger;

  const content = (
    <>
      <View style={[styles.dot, { backgroundColor: dotColor, borderColor: colors.border }]} />
      <Text style={[styles.label, { color: colors.text }]}>{label ?? LABELS[status]}</Text>
    </>
  );
  const badgeStyle = [styles.badge, { backgroundColor: colors.card, borderColor: colors.border }];
  if (!onPress) return <View style={badgeStyle}>{content}</View>;
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={`Rouvrir la session : ${label ?? LABELS[status]}`}
      style={({ pressed }) => [badgeStyle, { opacity: pressed ? 0.6 : 1 }]}>
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    borderRadius: 2,
    borderWidth: 2,
    paddingVertical: 5,
    paddingHorizontal: 8,
  },
  dot: {
    width: 10,
    height: 10,
    borderWidth: 1,
  },
  label: {
    fontSize: 8,
  },
});
