import DateTimePicker from '@react-native-community/datetimepicker';
import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, View, useColorScheme } from 'react-native';

import { MapFocus } from '@/components/home/map-focus';
import {
  Chip,
  DialogButtons,
  DialogLabel,
  DialogNotes,
  PixelDialog,
} from '@/components/home/pixel-dialog';
import { Text } from '@/components/text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { spaceAt, SPACE_LABELS, type Spot } from '@/lib/house';
import { supabase } from '@/lib/supabase';
import type { NightLocation } from '@/lib/types';

/** Where he slept, relative to the bedroom (the bed gives the rest). */
const LOCATIONS: { value: NightLocation; emoji: string; label: string }[] = [
  { value: 'in_room', emoji: '🛏', label: 'DANS LA CHAMBRE' },
  { value: 'outside_room', emoji: '🚪', label: 'EN DEHORS' },
  { value: 'half_half', emoji: '🌗', label: 'MOITIÉ MOITIÉ' },
];

/** Last night can be logged, or up to 2 nights back. */
const NIGHT_OFFSETS = [0, 1, 2] as const;

/** « NUIT DU 20 »: bedtime day for the night at `offset`. */
function nightLabel(offset: number): string {
  const start = new Date();
  start.setDate(start.getDate() - offset - 1);
  return `NUIT DU ${start.getDate()}`;
}

/**
 * Night of sleep: which night + where (relative to the bedroom) + time
 * range. Night whines detected by YAMNet are orphan episodes
 * (no session, no video): they are linked by time range; the
 * count is announced on save, the timeline is in the detail screen.
 */
export function NightModal({
  visible,
  openId,
  topOffset,
  dogId,
  basketPos,
  onRepositionBasket,
  onClose,
  onSaved,
}: {
  visible: boolean;
  /** Incremented on each OPENING from the button: form reset.
      Reopening after moving the bed keeps the same id
      (the entered state is kept). */
  openId: number;
  topOffset: number;
  dogId: string | null;
  /** Current bed position (center, map units). */
  basketPos: Spot;
  /** Closes the modal to move the bed on the map. */
  onRepositionBasket: () => void;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const colors = useTheme();
  const scheme = useColorScheme();
  const [location, setLocation] = useState<NightLocation | null>(null);
  const [nightOffset, setNightOffset] = useState<number>(0);
  const [notes, setNotes] = useState('');
  const [bedTime, setBedTime] = useState<Date>(new Date());
  const [wakeTime, setWakeTime] = useState<Date>(new Date());

  // Resets the form on every NEW opening (openId), not
  // on reopening after moving the bed (adjusted during
  // render; no setState in an effect).
  const [lastOpenId, setLastOpenId] = useState(openId);
  if (openId !== lastOpenId) {
    setLastOpenId(openId);
    setLocation(null);
    setNightOffset(0);
    setNotes('');
    const bed = new Date();
    bed.setHours(23, 0, 0, 0);
    const wake = new Date();
    wake.setHours(8, 0, 0, 0);
    setBedTime(bed);
    setWakeTime(wake);
  }

  const save = async () => {
    if (!dogId || !location) return;
    // The chosen night moves wake-up AND bedtime back by `nightOffset` days;
    // bedtime is the day before as soon as it is later than wake-up
    // (23:00 → 08:00). Both times are editable.
    const started = new Date(bedTime);
    const ended = new Date(wakeTime);
    started.setDate(started.getDate() - nightOffset);
    ended.setDate(ended.getDate() - nightOffset);
    if (started.getTime() >= ended.getTime()) started.setDate(started.getDate() - 1);

    const { error } = await supabase.from('nights').insert({
      dog_id: dogId,
      started_at: started.toISOString(),
      ended_at: ended.toISOString(),
      location,
      notes: notes.trim() || null,
      basket_x: Math.round(basketPos.x),
      basket_y: Math.round(basketPos.y),
      basket_space: spaceAt(basketPos.x, basketPos.y),
    });
    if (error) {
      Alert.alert('Erreur', `Nuit non enregistrée : ${error.message}`);
      return;
    }

    // Night vocalizations: the YAMNet episodes in the range (orphans;
    // a night is not a session, there is no video).
    const { count } = await supabase
      .from('vocal_episodes')
      .select('id', { count: 'exact', head: true })
      .eq('dog_id', dogId)
      .gte('started_at', started.toISOString())
      .lte('started_at', ended.toISOString());

    onClose();
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const n = count ?? 0;
    onSaved(
      n === 0
        ? '🌙 NUIT NOTÉE · AUCUNE VOCALISE 🎉'
        : `🌙 NUIT NOTÉE · ${n} VOCALISE${n > 1 ? 'S' : ''} DANS LA NUIT`
    );
  };

  return (
    <PixelDialog visible={visible} onRequestClose={onClose} title="🌙 DODO" topOffset={topOffset}>
      <DialogLabel>QUELLE NUIT ?</DialogLabel>
      <View style={styles.row}>
        {NIGHT_OFFSETS.map((offset) => (
          <Chip
            key={offset}
            label={nightLabel(offset)}
            selected={nightOffset === offset}
            onPress={() => setNightOffset(offset)}
          />
        ))}
      </View>
      <DialogLabel>OÙ ?</DialogLabel>
      <View style={styles.row}>
        {LOCATIONS.map(({ value, emoji, label }) => (
          <Chip
            key={value}
            emoji={emoji}
            label={label}
            selected={location === value}
            onPress={() => setLocation(value)}
          />
        ))}
      </View>
      <View style={styles.basketHeader}>
        <DialogLabel>POSITION DU PANIER · {SPACE_LABELS[spaceAt(basketPos.x, basketPos.y)]}</DialogLabel>
        <Pressable onPress={onRepositionBasket} hitSlop={6}>
          <Text style={[styles.modify, { color: colors.accent }]}>MODIFIER</Text>
        </Pressable>
      </View>
      <MapFocus center={basketPos} night={scheme === 'dark'} />
      <DialogNotes value={notes} onChangeText={setNotes} placeholder="Détails de la nuit…" />
      <View style={styles.timeRow}>
        <View style={styles.timeCol}>
          <DialogLabel>COUCHER</DialogLabel>
          <DateTimePicker
            value={bedTime}
            mode="time"
            display="compact"
            themeVariant={scheme === 'dark' ? 'dark' : 'light'}
            onChange={(_, date) => {
              if (date) setBedTime(date);
            }}
          />
        </View>
        <View style={styles.timeCol}>
          <DialogLabel>LEVER</DialogLabel>
          <DateTimePicker
            value={wakeTime}
            mode="time"
            display="compact"
            themeVariant={scheme === 'dark' ? 'dark' : 'light'}
            onChange={(_, date) => {
              if (date) setWakeTime(date);
            }}
          />
        </View>
      </View>
      <DialogButtons onCancel={onClose} onConfirm={save} confirmDisabled={!location} />
    </PixelDialog>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  basketHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.sm,
    marginTop: 2,
  },
  modify: {
    fontSize: 8,
  },
  timeRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginTop: 2,
  },
  timeCol: {
    flex: 1,
    alignItems: 'flex-start',
    gap: 6,
  },
});
