import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { useTheme } from '@/hooks/use-theme';
import { openEpisodeClip } from '@/lib/clips';
import {
  episodeDurationSeconds,
  formatDuration,
  formatTime,
  formatVolume,
  KIND_EMOJI,
} from '@/lib/format';
import type { VocalEpisode } from '@/lib/types';

/** Pixel "watch the video clip" button for an episode (1 h signed URL). */
export function ClipButton({ clipPath }: { clipPath: string }) {
  const colors = useTheme();
  const [isOpening, setIsOpening] = useState(false);

  const open = async () => {
    setIsOpening(true);
    try {
      await openEpisodeClip(clipPath);
    } catch (error) {
      Alert.alert('Erreur', error instanceof Error ? error.message : 'Clip indisponible.');
    } finally {
      setIsOpening(false);
    }
  };

  return (
    <Pressable
      onPress={open}
      disabled={isOpening}
      hitSlop={8}
      style={[
        styles.clipButton,
        { backgroundColor: colors.accent, borderColor: colors.border, opacity: isOpening ? 0.5 : 1 },
      ]}>
      {isOpening ? (
        <ActivityIndicator size="small" color={colors.accentText} />
      ) : (
        <Text style={[styles.clipButtonText, { color: colors.accentText }]}>▶ CLIP</Text>
      )}
    </Pressable>
  );
}

/**
 * Vocal episode row (time · type · duration · VOL n/5 · ▶ CLIP),
 * shared by the session detail and the live panel. `children`
 * holds the optional actions (ÉCARTER / ✕ in the detail).
 */
export function EpisodeRow({
  episode,
  children,
}: {
  episode: VocalEpisode;
  children?: React.ReactNode;
}) {
  const colors = useTheme();
  // Whine promoted from "Other noises": its clip lives in the
  // noises/ subfolder; the row shows in blue to spot it.
  const isPromotedNoise = episode.clip_path?.includes('/noises/') ?? false;
  return (
    <View style={[styles.row, episode.dismissed && styles.dismissed]}>
      <View
        style={[styles.dot, { backgroundColor: isPromotedNoise ? colors.info : colors.bark }]}
      />
      <Text style={[styles.text, { color: isPromotedNoise ? colors.info : colors.text }]}>
        {formatTime(episode.started_at)} · {KIND_EMOJI[episode.kind] ?? ''}{' '}
        {formatDuration(episodeDurationSeconds(episode.started_at, episode.ended_at))}
        {formatVolume(episode.peak_rms) ? ` · ${formatVolume(episode.peak_rms)}` : ''}
        {isPromotedNoise ? ' · COUINEMENT PROMU' : episode.source === 'manual' ? ' · MANUEL' : ''}
        {episode.dismissed ? ' · ÉCARTÉ' : ''}
      </Text>
      {episode.clip_path ? <ClipButton clipPath={episode.clip_path} /> : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 2,
  },
  text: {
    fontSize: 7,
    lineHeight: 11,
    flex: 1,
    flexShrink: 1,
  },
  // Dismissed episode: visible but grayed out (still viewable, clip included).
  dismissed: {
    opacity: 0.45,
  },
  clipButton: {
    borderWidth: 2,
    borderRadius: 2,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  clipButtonText: {
    fontSize: 7,
  },
});
