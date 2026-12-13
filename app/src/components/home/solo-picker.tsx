import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { SlideInUp, SlideOutUp } from 'react-native-reanimated';
import Svg, { G, Rect } from 'react-native-svg';

import { Text } from '@/components/text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { DepartureState, HumanLocation, Person } from '@/lib/types';

const STATES: { value: DepartureState; emoji: string; label: string }[] = [
  { value: 'asleep', emoji: '😴', label: 'ENDORMI' },
  { value: 'settled', emoji: '😌', label: 'POSÉ' },
  { value: 'active', emoji: '⚡', label: 'ACTIF' },
  { value: 'following', emoji: '👀', label: 'NOUS SUIVAIT' },
];

const LOCATIONS: { value: HumanLocation; label: string }[] = [
  { value: 'couloir', label: 'COULOIR' },
  { value: 'en_bas', label: 'EN BAS' },
  { value: 'dehors', label: 'DEHORS' },
];

/** Family avatars (same sprites as the map). */
const AVATARS: Record<Exclude<Person, 'ubuntu'>, { source: number; w: number; h: number }> = {
  greg: { source: require('../../../assets/images/avatars/greg.png'), w: 22, h: 30 },
  fiona: { source: require('../../../assets/images/avatars/fio.png'), w: 24, h: 32 },
};

export type Participant = Exclude<Person, 'ubuntu'>;

const PARTICIPANTS: { value: Participant; label: string }[] = [
  { value: 'fiona', label: 'FIONA' },
  { value: 'greg', label: 'GREG' },
];

/** "Downstairs" background: grass, path, two pixel fir trees on
 * the sides (the avatar takes the center). `none`: nothing is cropped, and the
 * flat areas (grass, path) stretch without distortion. */
function DownstairsBackground() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 132 44" preserveAspectRatio="none">
      <Rect x={0} y={0} width={132} height={44} fill="#78C050" />
      <Rect x={0} y={0} width={66} height={22} fill="#86CC5E" />
      <Rect x={66} y={22} width={66} height={22} fill="#86CC5E" />
      {/* Path on the ground */}
      <Rect x={0} y={28} width={132} height={12} fill="#D8B078" />
      <Rect x={0} y={28} width={132} height={1.5} fill="#BC9258" />
      <Rect x={0} y={38.5} width={132} height={1.5} fill="#BC9258" />
      {/* Two fir trees on the sides, above the path */}
      {[8, 110].map((x) => (
        <G key={`t${x}`}>
          <Rect x={x + 5} y={22} width={4} height={5} fill="#7A4A28" />
          <Rect x={x} y={16} width={14} height={7} fill="#2E6828" />
          <Rect x={x + 1} y={11} width={12} height={6} fill="#3E8834" />
          <Rect x={x + 3} y={7} width={8} height={5} fill="#54A448" />
        </G>
      ))}
    </Svg>
  );
}

/**
 * Cell shared by the three sections: a FIXED-height visual (emoji,
 * avatar or scene) above a label; all cells have the same
 * height and the same structure. Selected: thick accent border.
 */
function PickOption({
  visual,
  label,
  selected,
  onPress,
}: {
  visual: ReactNode;
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  const colors = useTheme();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.option,
        {
          borderColor: selected ? colors.accent : colors.border,
          borderWidth: selected ? 3 : 2,
          backgroundColor: colors.background,
          opacity: pressed ? 0.6 : 1,
        },
      ]}>
      <View style={styles.optionVisual}>{visual}</View>
      <Text style={[styles.optionText, { color: colors.text }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Section title (same style in the picker and the session sheet). */
function SectionTitle({ children }: { children: ReactNode }) {
  const colors = useTheme();
  return <Text style={[styles.title, { color: colors.accent }]}>{children}</Text>;
}

/** Section 1: Ubuntu's state at departure. */
export function DepartureStateRow({
  title = 'IL ÉTAIT COMMENT AU DÉPART ?',
  value,
  onPick,
  header,
}: {
  title?: string;
  value: DepartureState | null;
  onPick: (state: DepartureState) => void;
  /** Optional content right of the title (e.g. the close cross). */
  header?: ReactNode;
}) {
  return (
    <>
      <View style={styles.header}>
        <SectionTitle>{title}</SectionTitle>
        {header}
      </View>
      <View style={styles.row}>
        {STATES.map(({ value: state, emoji, label }) => (
          <PickOption
            key={state}
            visual={<Text style={styles.optionEmoji}>{emoji}</Text>}
            label={label}
            selected={value === state}
            onPress={() => onPick(state)}
          />
        ))}
      </View>
    </>
  );
}

/** Section 2: who takes part (unchecked = not in the apartment at all). */
export function ParticipantsRow({
  title = 'QUI PARTICIPE ?',
  value,
  onToggle,
}: {
  title?: string;
  value: Participant[];
  onToggle: (who: Participant) => void;
}) {
  return (
    <>
      <SectionTitle>{title}</SectionTitle>
      <View style={styles.row}>
        {PARTICIPANTS.map(({ value: who, label }) => {
          const selected = value.includes(who);
          const sprite = AVATARS[who];
          return (
            <PickOption
              key={who}
              visual={
                <Image
                  source={sprite.source}
                  style={{ width: sprite.w, height: sprite.h, opacity: selected ? 1 : 0.35 }}
                  contentFit="contain"
                />
              }
              label={label}
              selected={selected}
              onPress={() => onToggle(who)}
            />
          );
        })}
      </View>
    </>
  );
}

/** Section 3: where THIS participant will be (was); their avatar on three backgrounds.
 * One row per participant: Fiona can be in the hallway while
 * Greg is downstairs. */
export function HumanLocationRow({
  title,
  person,
  value,
  onPick,
}: {
  title: string;
  /** The participant concerned (their avatar is placed on the scenes). */
  person: Participant;
  value: HumanLocation | null;
  onPick: (location: HumanLocation) => void;
}) {
  const avatar = AVATARS[person];
  return (
    <>
      <SectionTitle>{title}</SectionTitle>
      <View style={styles.row}>
        {LOCATIONS.map(({ value: location, label }) => (
          <PickOption
            key={location}
            visual={
              <>
                {location === 'couloir' ? (
                  <View style={[StyleSheet.absoluteFill, styles.hallway]} />
                ) : location === 'en_bas' ? (
                  <View style={StyleSheet.absoluteFill}>
                    <DownstairsBackground />
                  </View>
                ) : (
                  <LinearGradient
                    colors={['#E84848', '#E89840', '#E8D848', '#50B858', '#4890E0', '#9058C8']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={StyleSheet.absoluteFill}
                  />
                )}
                <Image
                  source={avatar.source}
                  style={{ width: avatar.w, height: avatar.h }}
                  contentFit="contain"
                />
              </>
            }
            label={label}
            selected={value === location}
            onPress={() => onPick(location)}
          />
        ))}
      </View>
    </>
  );
}

/** Title of a participant's location row. */
export function locationRowTitle(person: Participant, past: boolean): string {
  const name = person === 'fiona' ? 'FIONA' : 'GREG';
  return past ? `OÙ ÉTAIT ${name} ?` : `OÙ SERA ${name} ?`;
}

/**
 * Mini-picker shown right after the SOLO tap: (1) Ubuntu's state at
 * departure (the most predictive variable), (2) who takes part in
 * the exercise (both by default; unchecking someone = they were not
 * in the apartment at all) and (3) where EACH participant will be during
 * the session, one row per checked participant. The panel closes
 * by itself once the state and all locations are answered.
 */
export function SoloPicker({
  top,
  suggestedMinutes,
  onPickState,
  onPickLocation,
  onPickParticipants,
  onPickTarget,
  onDismiss,
}: {
  top: number;
  /** Suggested level (minutes), preselected, changeable in one tap. */
  suggestedMinutes: number | null;
  onPickState: (state: DepartureState) => void;
  /** Location of ONE participant (called once per row). */
  onPickLocation: (person: Participant, location: HumanLocation) => void;
  onPickParticipants: (participants: Participant[]) => void;
  /** Target session duration (minutes). */
  onPickTarget: (minutes: number) => void;
  onDismiss: () => void;
}) {
  const colors = useTheme();
  const [pickedState, setPickedState] = useState<DepartureState | null>(null);
  const [target, setTarget] = useState<number | null>(suggestedMinutes);
  // The suggestion can arrive after mount (async request): it
  // preselects the level as long as the user has not picked anything.
  const [prevSuggested, setPrevSuggested] = useState(suggestedMinutes);
  if (suggestedMinutes !== prevSuggested) {
    setPrevSuggested(suggestedMinutes);
    if (target == null && suggestedMinutes != null) setTarget(suggestedMinutes);
  }
  const [locations, setLocations] = useState<Record<Participant, HumanLocation | null>>({
    fiona: null,
    greg: null,
  });
  const [participants, setParticipants] = useState<Participant[]>(['fiona', 'greg']);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Closes the panel (a moment later) once everything is answered:
      the state + the location of EACH checked participant. */
  const maybeClose = (
    state: DepartureState | null,
    nextLocations: Record<Participant, HumanLocation | null>,
    nextParticipants: Participant[]
  ) => {
    if (!state || closeTimer.current) return;
    if (nextParticipants.some((p) => !nextLocations[p])) return;
    closeTimer.current = setTimeout(onDismiss, 350);
  };

  const pickState = (state: DepartureState) => {
    setPickedState(state);
    onPickState(state);
    maybeClose(state, locations, participants);
  };

  const pickTarget = (minutes: number) => {
    setTarget(minutes);
    onPickTarget(minutes);
  };

  /** Duration chips: the usual levels + the suggestion (deduplicated). */
  const targetChoices = Array.from(
    new Set([5, 15, 30, 60, 120, ...(suggestedMinutes ? [suggestedMinutes] : [])])
  ).sort((a, b) => a - b);

  const pickLocation = (person: Participant, location: HumanLocation) => {
    const next = { ...locations, [person]: location };
    setLocations(next);
    onPickLocation(person, location);
    maybeClose(pickedState, next, participants);
  };

  /** Checks/unchecks a participant (at least one must remain). */
  const toggleParticipant = (who: Participant) => {
    const next = participants.includes(who)
      ? participants.filter((p) => p !== who)
      : [...participants, who];
    if (next.length === 0) return;
    setParticipants(next);
    onPickParticipants(next);
    maybeClose(pickedState, locations, next);
  };

  return (
    <Animated.View
      entering={SlideInUp.duration(240)}
      exiting={SlideOutUp.duration(160)}
      style={[
        styles.panel,
        {
          top,
          backgroundColor: colors.card,
          borderColor: colors.border,
          boxShadow: `4px 4px 0px 0px ${colors.border}`,
        },
      ]}>
      <DepartureStateRow
        value={pickedState}
        onPick={pickState}
        header={
          <Pressable onPress={onDismiss} hitSlop={8}>
            <Text style={[styles.dismiss, { color: colors.textSecondary }]}>✕</Text>
          </Pressable>
        }
      />
      {/* Lever #1: leaving while he follows us = ~13 % vocalization on
          average, vs ~2 % when asleep. A reminder, not a ban. */}
      {pickedState === 'following' ? (
        <View style={[styles.warning, { borderColor: colors.danger }]}>
          <Text style={[styles.warningText, { color: colors.danger }]}>
            👀 DÉPART À HAUT RISQUE : QUAND IL SUIT, ~13% DE VOCALISES (VS 2% ENDORMI).
            ATTENDRE 10 MIN QU&apos;IL SE POSE ?
          </Text>
        </View>
      ) : null}
      {/* Target level: pre-filled by the suggestion, changeable in one tap. */}
      <SectionTitle>
        OBJECTIF DE DURÉE ?{suggestedMinutes ? ` (SUGGÉRÉ : ${suggestedMinutes} MIN)` : ''}
      </SectionTitle>
      <View style={styles.row}>
        {targetChoices.map((minutes) => {
          const selected = target === minutes;
          return (
            <Pressable
              key={minutes}
              onPress={() => pickTarget(minutes)}
              style={[
                styles.targetChip,
                {
                  backgroundColor: selected ? colors.accent : colors.background,
                  borderColor: selected ? colors.accent : colors.border,
                },
              ]}>
              <Text
                style={[
                  styles.targetChipText,
                  { color: selected ? colors.accentText : colors.text },
                ]}>
                {minutes >= 60 ? `${minutes / 60} H` : `${minutes}`}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <ParticipantsRow value={participants} onToggle={toggleParticipant} />
      {/* One location row PER checked participant. */}
      {PARTICIPANTS.filter(({ value }) => participants.includes(value)).map(({ value }) => (
        <HumanLocationRow
          key={value}
          title={locationRowTitle(value, false)}
          person={value}
          value={locations[value]}
          onPick={(location) => pickLocation(value, location)}
        />
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  panel: {
    position: 'absolute',
    left: Spacing.md,
    right: Spacing.md,
    borderWidth: 3,
    borderRadius: 2,
    padding: Spacing.md,
    gap: Spacing.sm,
    zIndex: 130,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  title: {
    fontSize: 8,
    flexShrink: 1,
  },
  dismiss: {
    fontSize: 10,
  },
  row: {
    flexDirection: 'row',
    gap: 6,
  },
  // Shared cell: 44-high visual + label; same height everywhere.
  option: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
    borderRadius: 2,
    paddingBottom: 6,
    overflow: 'hidden',
  },
  optionVisual: {
    alignSelf: 'stretch',
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  optionEmoji: {
    fontSize: 16,
  },
  optionText: {
    fontSize: 5.5,
  },
  hallway: {
    backgroundColor: '#55555E',
  },
  warning: {
    borderWidth: 2,
    borderRadius: 2,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  warningText: {
    fontSize: 6.5,
    lineHeight: 11,
  },
  targetChip: {
    flex: 1,
    borderWidth: 2,
    borderRadius: 2,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  targetChipText: {
    fontSize: 7,
  },
});
