import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { Link, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Alert, Pressable, SectionList, StyleSheet, View } from 'react-native';
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, { FadeOut, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Chip, DialogButtons, DialogLabel, DialogNotes, PixelDialog } from '@/components/home/pixel-dialog';
import type { Participant } from '@/components/home/solo-picker';
import { ScreenTitle } from '@/components/screen-title';
import { Text } from '@/components/text';
import { EmptyState } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { formatDate, formatDuration, formatTime, parisDayKey } from '@/lib/format';
import { DEFAULT_GOALS, fetchGoals, type Goals } from '@/lib/goals';
import { SPACE_LABELS } from '@/lib/house';
import { supabase } from '@/lib/supabase';
import type {
  Activity,
  DayNote,
  FakeCue,
  HumanLocation,
  Night,
  OverallSession,
  SessionSummary,
} from '@/lib/types';
import { useDog } from '@/lib/use-dog';

/** Journal event types (filterable). */
type EventType =
  | 'session'
  | 'walk'
  | 'meal'
  | 'mat'
  | 'fake_cue'
  | 'care'
  | 'velcro'
  | 'training'
  | 'incident'
  | 'health'
  | 'note'
  | 'night'
  | 'overall';

const EVENT_DEFS: { type: EventType; emoji: string; label: string }[] = [
  { type: 'session', emoji: '🔴', label: 'SESSIONS' },
  { type: 'night', emoji: '🌙', label: 'NUITS' },
  { type: 'walk', emoji: '🚶', label: 'SORTIES' },
  { type: 'meal', emoji: '🍖', label: 'REPAS' },
  { type: 'mat', emoji: '🐾', label: 'TAPIS' },
  { type: 'fake_cue', emoji: '🔑', label: 'FAUX SIGNAUX' },
  { type: 'overall', emoji: '🎯', label: 'EXERCICES' },
  { type: 'velcro', emoji: '🍯', label: 'VELCRO' },
  { type: 'care', emoji: '🤝', label: 'GARDES' },
  { type: 'training', emoji: '🎓', label: 'DRESSAGE' },
  { type: 'incident', emoji: '⚠️', label: 'INCIDENTS' },
  { type: 'health', emoji: '🩺', label: 'SANTÉ' },
  { type: 'note', emoji: '🗒️', label: 'NOTES' },
];

const ALL_TYPES = EVENT_DEFS.map((d) => d.type);

const CUE_LABELS: Record<FakeCue, string> = {
  keys: 'clés',
  shoes: 'chaussures',
  socks: 'chaussettes',
  elevator: 'ascenseur',
  stairs: 'escalier',
  gate: 'portail',
};

const NIGHT_LOCATION_LABELS = {
  outside_room: 'en dehors de la chambre',
  in_room: 'dans la chambre',
  half_half: 'moitié dans la chambre',
  on_bed: 'sur le lit',
} as const;

const MEAL_KIND_LABELS = { kibble: 'croquettes', pate: 'pâté', other: 'autre' } as const;

/** Calm threshold (%) from which a session counts as "successful". */
const CALM_SUCCESS_PERCENT = 90;

/** Periods offered by the COPY button (`days: null` = everything). */
interface CopyRange {
  label: string;
  days: number | null;
}

const COPY_RANGES: CopyRange[] = [
  { label: '3 derniers jours', days: 3 },
  { label: 'Dernière semaine', days: 7 },
  { label: 'Dernier mois', days: 30 },
  { label: 'Tout l’historique', days: null },
];

/** Where the humans were during the session. */
const HUMAN_LOCATION_LABELS: Record<HumanLocation, string> = {
  couloir: 'Couloir',
  en_bas: 'En bas',
  dehors: 'Dehors',
};

/** The `sessions` columns missing from the session_summaries view. */
interface SessionExtras {
  participants: Participant[] | null;
  greg_location: HumanLocation | null;
  fiona_location: HumanLocation | null;
  human_location: HumanLocation | null;
  notes?: string | null;
}

/**
 * Who left Ubuntu alone (replaces the old "Leaving together" particular)
 * — shown under each session and included in the text export.
 */
function participantsLabel(people: Participant[] | null | undefined): string | null {
  if (!people || people.length === 0) return null;
  if (people.includes('greg') && people.includes('fiona')) return 'Fiona & Greg';
  if (people.includes('greg')) return 'Greg';
  return 'Fiona';
}

/**
 * Where the participants were: a single mention if everyone was in the
 * same place, otherwise both separated by a bar. Old sessions
 * fall back to the old single `human_location` field.
 */
function locationLabel(extras: SessionExtras | undefined): string | null {
  if (!extras) return null;
  const people = extras.participants ?? ['greg', 'fiona'];
  const values = people
    .map((person) => (person === 'greg' ? extras.greg_location : extras.fiona_location))
    .map((value) => value ?? extras.human_location)
    .filter((value): value is HumanLocation => !!value);
  const unique = [...new Set(values)];
  if (unique.length === 0) return null;
  return unique.map((value) => HUMAN_LOCATION_LABELS[value]).join(' / ');
}

const FRACTION_LABELS: Record<number, string> = {
  0.25: '¼',
  0.5: '½',
  0.75: '¾',
  1: 'toute la ration',
};

/** An event of the unified feed: two lines (title + info), detail link,
 * swipe to delete. */
interface FeedItem {
  key: string;
  type: EventType;
  at: string;
  /** Line 1: emoji + time(s). */
  title: string;
  /** Line 2: the info, on a single line. */
  detail: string;
  /** % calm, on the right (alone sessions only). */
  calmPercent?: number;
  /** Detail route (editable for everything except sessions). */
  href: Href;
  /** Table + id for swipe-to-delete. */
  table: 'sessions' | 'activities' | 'nights' | 'overall_sessions';
  id: string;
}

interface DaySection {
  title: string;
  /** Sortable day key (YYYY-MM-DD, Paris time), for the day note. */
  dayKey: string;
  data: FeedItem[];
}

export default function HistoryScreen() {
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const { dog } = useDog();
  const [summaries, setSummaries] = useState<SessionSummary[]>([]);
  /** Participants and locations, by session id. */
  const [sessionExtras, setSessionExtras] = useState<Record<string, SessionExtras>>({});
  const [activities, setActivities] = useState<Activity[]>([]);
  const [nights, setNights] = useState<Night[]>([]);
  const [overalls, setOveralls] = useState<OverallSession[]>([]);
  /** Day notes, indexed by YYYY-MM-DD day. */
  const [dayNotes, setDayNotes] = useState<Record<string, DayNote>>({});
  /** Day being edited in the note modal (key + label). */
  const [noteEditor, setNoteEditor] = useState<{ dayKey: string; title: string } | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  /** Daily goals (for the legend of the COPY export). */
  const [goals, setGoals] = useState<Goals>(DEFAULT_GOALS);
  const [enabled, setEnabled] = useState<EventType[]>(ALL_TYPES);
  const [filterOpen, setFilterOpen] = useState(false);
  /** Period menu of the COPY button. */
  const [copyOpen, setCopyOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const load = useCallback(async () => {
    const [
      sessionsRes,
      extrasRes,
      activitiesRes,
      nightsRes,
      overallsRes,
      dayNotesRes,
    ] = await Promise.all([
      supabase
        .from('session_summaries')
        .select('*')
        .not('ended_at', 'is', null)
        .order('started_at', { ascending: false })
        .limit(100),
      // Participants and locations: missing from the session_summaries view.
      supabase
        .from('sessions')
        .select('id, participants, greg_location, fiona_location, human_location')
        .order('started_at', { ascending: false })
        .limit(100),
      supabase.from('activities').select('*').order('at', { ascending: false }).limit(200),
      supabase.from('nights').select('*').order('started_at', { ascending: false }).limit(60),
      supabase.from('overall_sessions').select('*').order('at', { ascending: false }).limit(60),
      supabase.from('day_notes').select('*').order('day', { ascending: false }).limit(120),
    ]);
    if (sessionsRes.error)
      console.warn('Could not load history:', sessionsRes.error.message);
    setSummaries((sessionsRes.data as SessionSummary[] | null) ?? []);
    const extras: Record<string, SessionExtras> = {};
    for (const row of ((extrasRes.data as ({ id: string } & SessionExtras)[] | null) ?? [])) {
      extras[row.id] = row;
    }
    setSessionExtras(extras);
    setActivities((activitiesRes.data as Activity[] | null) ?? []);
    setNights((nightsRes.data as Night[] | null) ?? []);
    setOveralls((overallsRes.data as OverallSession[] | null) ?? []);
    const notesByDay: Record<string, DayNote> = {};
    for (const n of (dayNotesRes.data as DayNote[] | null) ?? []) notesByDay[n.day] = n;
    setDayNotes(notesByDay);
    setIsLoading(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
      // Daily goals (configurable in Settings).
      if (dog) fetchGoals(dog.id).then(setGoals);
    }, [load, dog])
  );

  const onRefresh = useCallback(async () => {
    setIsRefreshing(true);
    await load();
    setIsRefreshing(false);
  }, [load]);

  // ---------------------------------------------------- Filtered unified feed

  const sections = useMemo<DaySection[]>(() => {
    const items: FeedItem[] = [];
    const info = (parts: (string | null | undefined | false)[]) =>
      parts.filter(Boolean).join(' · ');

    for (const s of summaries) {
      const seconds = s.ended_at
        ? (new Date(s.ended_at).getTime() - new Date(s.started_at).getTime()) / 1000
        : 0;
      // Night sessions (noises logged, no video) live under NUITS.
      if (s.kind !== 'night' || !enabled.includes('night')) continue;
      items.push({
        key: `s-${s.session_id}`,
        type: 'night',
        at: s.started_at,
        title: `🌙 ${formatTime(s.started_at)}${s.ended_at ? ` → ${formatTime(s.ended_at)}` : ''}`,
        detail: info([
          formatDuration(seconds),
          `${s.episode_count} vocalise${s.episode_count > 1 ? 's' : ''}`,
          `vocal ${formatDuration(s.total_vocal_seconds)}`,
        ]),
        calmPercent: s.calm_percent,
        href: { pathname: '/session/[id]', params: { id: s.session_id } },
        table: 'sessions',
        id: s.session_id,
      });
    }
    if (enabled.includes('session')) {
      for (const s of summaries) {
        if (s.kind === 'night') continue;
        const seconds = s.ended_at
          ? (new Date(s.ended_at).getTime() - new Date(s.started_at).getTime()) / 1000
          : 0;
        // Successful session (≥ 90 % calm): green dot; otherwise
        // red dot and percentage in red.
        const dot = s.calm_percent >= CALM_SUCCESS_PERCENT ? '🟢' : '🔴';
        items.push({
          key: `s-${s.session_id}`,
          type: 'session',
          at: s.started_at,
          title: `${dot} ${formatTime(s.started_at)}${s.ended_at ? ` → ${formatTime(s.ended_at)}` : ''}`,
          // Duration · who took part · time vocalized · where they were.
          detail: info([
            formatDuration(seconds),
            participantsLabel(sessionExtras[s.session_id]?.participants),
            `vocal ${formatDuration(s.total_vocal_seconds)}`,
            locationLabel(sessionExtras[s.session_id]),
            s.is_exercise === false && 'subie',
          ]),
          calmPercent: s.calm_percent,
          href: { pathname: '/session/[id]', params: { id: s.session_id } },
          table: 'sessions',
          id: s.session_id,
        });
      }
    }
    for (const a of activities) {
      const href: Href = { pathname: '/event/[kind]/[id]', params: { kind: 'activity', id: a.id } };
      const base = { table: 'activities' as const, id: a.id, key: `a-${a.id}`, at: a.at, href };
      if (a.kind === 'walk' && enabled.includes('walk')) {
        const seconds = a.ended_at
          ? (new Date(a.ended_at).getTime() - new Date(a.at).getTime()) / 1000
          : null;
        items.push({
          ...base,
          type: 'walk',
          title: `🚶 ${formatTime(a.at)}${a.ended_at ? ` → ${formatTime(a.ended_at)}` : ''}`,
          detail: info([
            seconds != null ? formatDuration(seconds) : 'en cours',
            a.poop_small && '💩 petit',
            a.poop_big && '💩 gros',
            a.off_leash && '🐕 liberté',
            a.notes,
          ]),
        });
      } else if (a.kind === 'meal' && enabled.includes('meal')) {
        items.push({
          ...base,
          type: 'meal',
          title: `🍖 ${formatTime(a.at)}`,
          detail: info([
            a.meal_fraction != null
              ? FRACTION_LABELS[a.meal_fraction] ?? `${a.meal_fraction}`
              : null,
            a.meal_kind ? MEAL_KIND_LABELS[a.meal_kind] : null,
            a.notes,
          ]),
        });
      } else if (a.kind === 'mat' && enabled.includes('mat')) {
        items.push({ ...base, type: 'mat', title: `🐾 ${formatTime(a.at)}`, detail: 'visite du tapis' });
      } else if (a.kind === 'fake_cue' && enabled.includes('fake_cue')) {
        items.push({
          ...base,
          type: 'fake_cue',
          title: `🔑 ${formatTime(a.at)}`,
          detail: info([
            'faux signal',
            (a.cues ?? []).map((c) => CUE_LABELS[c] ?? c).join(' + ') || null,
          ]),
        });
      } else if (a.kind === 'care' && enabled.includes('care')) {
        items.push({
          ...base,
          type: 'care',
          title: `🤝 ${formatTime(a.at)}`,
          detail: info([
            'garde',
            a.caregiver,
            a.duration_minutes ? formatDuration(a.duration_minutes * 60) : null,
            a.notes,
          ]),
        });
      } else if (a.kind === 'velcro' && enabled.includes('velcro')) {
        const seconds = a.ended_at
          ? (new Date(a.ended_at).getTime() - new Date(a.at).getTime()) / 1000
          : null;
        items.push({
          ...base,
          type: 'velcro',
          title: `🍯 ${formatTime(a.at)}${a.ended_at ? ` → ${formatTime(a.ended_at)}` : ''}`,
          detail: info([
            'pot de colle',
            seconds != null ? formatDuration(seconds) : null,
            a.notes,
          ]),
        });
      } else if (a.kind === 'training' && enabled.includes('training')) {
        items.push({
          ...base,
          type: 'training',
          title: `🎓 ${formatTime(a.at)}`,
          detail: info([
            (a.commands ?? []).join(' + ') || 'dressage',
            a.success_rating ? `réussite ${a.success_rating}/5` : null,
            a.notes,
          ]),
        });
      } else if (a.kind === 'incident' && enabled.includes('incident')) {
        items.push({
          ...base,
          type: 'incident',
          title: `⚠️ ${formatTime(a.at)}`,
          detail: info(['incident', a.notes]),
        });
      } else if (a.kind === 'health' && enabled.includes('health')) {
        items.push({
          ...base,
          type: 'health',
          title: `🩺 ${formatTime(a.at)}`,
          detail: info(['santé', a.weight_kg ? `${a.weight_kg} kg` : null, a.notes]),
        });
      } else if (a.kind === 'note' && enabled.includes('note')) {
        items.push({
          ...base,
          type: 'note',
          title: `🗒️ ${formatTime(a.at)}`,
          detail: info([a.notes ?? 'note']),
        });
      }
    }
    if (enabled.includes('night')) {
      for (const n of nights) {
        items.push({
          key: `n-${n.id}`,
          type: 'night',
          // Grouped on the WAKE-UP day (the night of the 20th to the 21st shows on the 21st).
          at: n.ended_at,
          title: `🌙 ${formatTime(n.started_at)} → ${formatTime(n.ended_at)}`,
          detail: info([
            NIGHT_LOCATION_LABELS[n.location],
            n.basket_space ? `panier : ${SPACE_LABELS[n.basket_space].toLowerCase()}` : null,
            n.notes,
          ]),
          href: { pathname: '/event/[kind]/[id]', params: { kind: 'night', id: n.id } },
          table: 'nights',
          id: n.id,
        });
      }
    }
    if (enabled.includes('overall')) {
      for (const o of overalls) {
        items.push({
          key: `o-${o.id}`,
          type: 'overall',
          at: o.at,
          title: `🎯 ${formatTime(o.at)}`,
          detail: info([
            'exercice',
            `${o.duration_minutes} min`,
            o.mat_space ? SPACE_LABELS[o.mat_space].toLowerCase() : null,
            o.notes,
          ]),
          href: { pathname: '/event/[kind]/[id]', params: { kind: 'overall', id: o.id } },
          table: 'overall_sessions',
          id: o.id,
        });
      }
    }

    items.sort((a, b) => (a.at < b.at ? 1 : -1));

    const byDay: DaySection[] = [];
    for (const item of items) {
      const title = formatDate(item.at);
      const last = byDay[byDay.length - 1];
      if (last && last.title === title) last.data.push(item);
      else byDay.push({ title, dayKey: parisDayKey(item.at), data: [item] });
    }
    return byDay;
  }, [summaries, sessionExtras, activities, nights, overalls, enabled]);

  /** Saves (upsert) or clears the note of the day being edited. */
  const saveDayNote = useCallback(async () => {
    if (!noteEditor || !dog) return;
    const content = noteDraft.trim();
    const { dayKey } = noteEditor;
    if (!content) {
      // Field cleared → the note goes away.
      const { error } = await supabase
        .from('day_notes')
        .delete()
        .eq('dog_id', dog.id)
        .eq('day', dayKey);
      if (error) {
        Alert.alert('Erreur', `Note non supprimée : ${error.message}`);
        return;
      }
      setDayNotes((prev) => {
        const next = { ...prev };
        delete next[dayKey];
        return next;
      });
      setNoteEditor(null);
      return;
    }
    const { data, error } = await supabase
      .from('day_notes')
      .upsert(
        { dog_id: dog.id, day: dayKey, content, updated_at: new Date().toISOString() },
        { onConflict: 'dog_id,day' }
      )
      .select()
      .single();
    if (error) {
      Alert.alert('Erreur', `Note non enregistrée : ${error.message}`);
      return;
    }
    setDayNotes((prev) => ({ ...prev, [dayKey]: data as DayNote }));
    setNoteEditor(null);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  }, [noteEditor, noteDraft, dog]);

  const toggleType = useCallback((type: EventType) => {
    Haptics.selectionAsync();
    setEnabled((prev) =>
      prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]
    );
  }, []);

  /** Swipe-to-delete, for every entry type. */
  const deleteItem = useCallback(
    (item: FeedItem) => {
      Alert.alert(
        'Supprimer cette entrée ?',
        item.type === 'session'
          ? 'Ses vocalises seront conservées mais détachées de la session.'
          : 'Cette action est définitive.',
        [
          { text: 'Annuler', style: 'cancel' },
          {
            text: 'Supprimer',
            style: 'destructive',
            onPress: async () => {
              const { error } = await supabase.from(item.table).delete().eq('id', item.id);
              if (error) {
                Alert.alert('Erreur', `Suppression impossible : ${error.message}`);
                return;
              }
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              load();
            },
          },
        ]
      );
    },
    [load]
  );

  /**
   * COPY: the history as plain text over the chosen period, designed to
   * be pasted into an LLM (legend first, events grouped by day,
   * oldest to newest, durations and comments included).
   *
   * The data is RELOADED here: the screen's lists are capped
   * (100 sessions, 200 activities…) and are not enough for "the whole
   * history".
   */
  const copyRange = useCallback(async (range: CopyRange) => {
    setCopyOpen(false);
    const sinceIso = range.days
      ? new Date(Date.now() - range.days * 24 * 3600 * 1000).toISOString()
      : new Date(0).toISOString();
    const dur = (startIso: string, endIso: string | null) =>
      endIso
        ? formatDuration((new Date(endIso).getTime() - new Date(startIso).getTime()) / 1000)
        : 'en cours';

    const [
      summariesRes,
      sessionRowsRes,
      activitiesRes,
      nightsRes,
      overallsRes,
      dayNotesRes,
    ] = await Promise.all([
      supabase
        .from('session_summaries')
        .select('*')
        .not('ended_at', 'is', null)
        .gte('started_at', sinceIso)
        .order('started_at', { ascending: true })
        .limit(1000),
      // Notes, participants and locations: not in session_summaries.
      supabase
        .from('sessions')
        .select('id, notes, participants, greg_location, fiona_location, human_location')
        .gte('started_at', sinceIso)
        .limit(1000),
      supabase.from('activities').select('*').gte('at', sinceIso).limit(3000),
      supabase.from('nights').select('*').gte('ended_at', sinceIso).limit(500),
      supabase.from('overall_sessions').select('*').gte('at', sinceIso).limit(500),
      supabase.from('day_notes').select('*').limit(1000),
    ]);

    const rangeSummaries = (summariesRes.data as SessionSummary[] | null) ?? [];
    const sessionRows =
      (sessionRowsRes.data as ({ id: string } & SessionExtras)[] | null) ?? [];
    const rangeActivities = (activitiesRes.data as Activity[] | null) ?? [];
    const rangeNights = (nightsRes.data as Night[] | null) ?? [];
    const rangeOveralls = (overallsRes.data as OverallSession[] | null) ?? [];
    const rangeDayNotes: Record<string, DayNote> = {};
    for (const n of (dayNotesRes.data as DayNote[] | null) ?? []) rangeDayNotes[n.day] = n;

    const sessionNotes = new Map(sessionRows.map((r) => [r.id, r.notes]));
    const sessionById = new Map(sessionRows.map((r) => [r.id, r]));

    const info = (parts: (string | null | undefined | false)[]) =>
      parts.filter(Boolean).join(', ');
    const lines: { at: string; text: string }[] = [];

    for (const s of rangeSummaries) {
      const notes = sessionNotes.get(s.session_id);
      if (s.kind === 'night') {
        lines.push({
          at: s.started_at,
          text:
            `${formatTime(s.started_at)}–${s.ended_at ? formatTime(s.ended_at) : '?'} SESSION NUIT ` +
            `(${dur(s.started_at, s.ended_at)}, sans vidéo) — ${info([
              `${s.episode_count} épisode${s.episode_count > 1 ? 's' : ''} de vocalises`,
              `${formatDuration(s.total_vocal_seconds)} vocalisées`,
              notes ? `notes : ${notes}` : null,
            ])}`,
        });
        continue;
      }
      const extras = sessionById.get(s.session_id);
      const who = participantsLabel(extras?.participants);
      const where = locationLabel(extras);
      lines.push({
        at: s.started_at,
        text:
          `${formatTime(s.started_at)}–${s.ended_at ? formatTime(s.ended_at) : '?'} SESSION SOLO ` +
          `(${dur(s.started_at, s.ended_at)}) — ${info([
            who ? `qui part : ${who}` : null,
            where ? `où ils étaient : ${where.toLowerCase()}` : null,
            `${s.episode_count} épisode${s.episode_count > 1 ? 's' : ''} de vocalises`,
            `${formatDuration(s.total_vocal_seconds)} vocalisées`,
            `${Math.round(s.calm_percent)} % calme`,
            s.is_exercise === false && 'absence subie (pas un exercice)',
            notes ? `notes : ${notes}` : null,
          ])}`,
      });
    }
    for (const a of rangeActivities) {
      if (a.kind === 'walk') {
        lines.push({
          at: a.at,
          text: `${formatTime(a.at)}${a.ended_at ? `–${formatTime(a.ended_at)}` : ''} SORTIE (${dur(a.at, a.ended_at)}) — ${info([
            a.poop_small && 'petit caca',
            a.poop_big && 'gros caca',
            a.off_leash && 'lâché en liberté',
            a.notes ? `notes : ${a.notes}` : null,
          ]) || 'rien à signaler'}`,
        });
      } else if (a.kind === 'meal') {
        lines.push({
          at: a.at,
          text: `${formatTime(a.at)} REPAS — ${info([
            a.meal_fraction != null ? `${FRACTION_LABELS[a.meal_fraction] ?? a.meal_fraction} de la ration` : null,
            a.meal_kind ? MEAL_KIND_LABELS[a.meal_kind] : null,
            a.notes ? `notes : ${a.notes}` : null,
          ])}`,
        });
      } else if (a.kind === 'mat') {
        lines.push({ at: a.at, text: `${formatTime(a.at)} VISITE DU TAPIS (Ubuntu est allé de lui-même sur son tapis)` });
      } else if (a.kind === 'fake_cue') {
        lines.push({
          at: a.at,
          text: `${formatTime(a.at)} FAUX SIGNAL DE DÉPART — ${info([
            (a.cues ?? []).map((c) => CUE_LABELS[c] ?? c).join(' + ') || null,
            a.notes ? `notes : ${a.notes}` : null,
          ])}`,
        });
      } else if (a.kind === 'care') {
        lines.push({
          at: a.at,
          text: `${formatTime(a.at)} GARDE — ${info([
            a.caregiver ? `gardé par ${a.caregiver}` : null,
            a.duration_minutes ? formatDuration(a.duration_minutes * 60) : null,
            a.notes ? `notes : ${a.notes}` : null,
          ])}`,
        });
      } else if (a.kind === 'velcro') {
        lines.push({
          at: a.at,
          text: `${formatTime(a.at)}${a.ended_at ? `–${formatTime(a.ended_at)}` : ''} VELCRO (pot de colle, ${dur(a.at, a.ended_at)})${a.notes ? ` — notes : ${a.notes}` : ''}`,
        });
      }
    }
    for (const n of rangeNights) {
      lines.push({
        at: n.ended_at,
        text: `${formatTime(n.started_at)}–${formatTime(n.ended_at)} NUIT — ${info([
          NIGHT_LOCATION_LABELS[n.location],
          n.basket_space ? `panier : ${SPACE_LABELS[n.basket_space].toLowerCase()}` : null,
          n.notes ? `notes : ${n.notes}` : null,
        ])}`,
      });
    }
    for (const o of rangeOveralls) {
      lines.push({
        at: o.at,
        text: `${formatTime(o.at)} EXERCICE DE DRESSAGE — ${info([
          `${o.duration_minutes} min`,
          o.mat_space ? `tapis dans ${SPACE_LABELS[o.mat_space].toLowerCase()}` : null,
          o.notes ? `description : ${o.notes}` : null,
        ])}`,
      });
    }

    lines.sort((a, b) => (a.at < b.at ? -1 : 1));

    const byDay: string[] = [];
    let currentDay = '';
    for (const line of lines) {
      const day = formatDate(line.at);
      if (day !== currentDay) {
        currentDay = day;
        byDay.push(`\n=== ${day} ===`);
        // Free note for the day (e.g. where Ubuntu was), at the top of the day.
        const note = rangeDayNotes[parisDayKey(line.at)];
        if (note) byDay.push(`Note du jour : ${note.content}`);
      }
      byDay.push(`- ${line.text}`);
    }

    const period = range.days
      ? `${range.label.toLowerCase()}, du ${formatDate(sinceIso)} au ${formatDate(new Date().toISOString())}`
      : `tout l'historique${lines.length > 0 ? `, du ${formatDate(lines[0].at)} au ${formatDate(new Date().toISOString())}` : ''}`;
    const header = [
      `HISTORIQUE D'UBUNTU (chien) — ${period}.`,
      `Contexte : Ubuntu est un chien qu'on entraîne à rester seul (anxiété de séparation). Ses vocalises sont surveillées par caméra pendant les sessions.`,
      `Types d'événements :`,
      `- SESSION SOLO : Ubuntu seul à la maison (ou sur le palier) ; « % calme » = part du temps sans vocalise ; « qui part » = qui était là et l'a laissé seul (Greg, Fiona ou les deux) ; « où ils étaient » = couloir (sur le palier), en bas (dans l'immeuble) ou dehors.`,
      `- NUIT : où Ubuntu a dormi.`,
      `- SORTIE : balade. REPAS : nourriture. VISITE DU TAPIS : il va de lui-même se poser sur son tapis.`,
      `- FAUX SIGNAL DE DÉPART : désensibilisation (on joue avec clés/chaussures… sans partir, objectif ${goals.cues}/jour).`,
      `- EXERCICE DE DRESSAGE : session d'entraînement (Overall, obéissance… — objectif ${goals.overalls}/jour).`,
      `- VELCRO : il est « pot de colle », nous suit partout.`,
      `- GARDE : gardé par quelqu'un d'autre.`,
      `- « Note du jour » : note libre sur la journée (ex. où était Ubuntu s'il n'était pas à la maison).`,
    ].join('\n');

    await Clipboard.setStringAsync(`${header}\n${byDay.join('\n')}\n`);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    Alert.alert(
      'Copié !',
      `${range.label} : ${lines.length} événement${lines.length > 1 ? 's' : ''} dans le presse-papier.`
    );
  }, [goals]);

  const filterCount = enabled.length;

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      {/* Fixed title + FILTER button */}
      <View style={styles.titleWrap}>
        <ScreenTitle
          title="JOURNAL"
          right={
            <View style={styles.headerButtons}>
              <Pressable
                onPress={() => setCopyOpen(true)}
                style={[
                  styles.filterButton,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ]}>
                <Text style={[styles.filterButtonText, { color: colors.text }]}>⧉ COPIER</Text>
              </Pressable>
              <Pressable
                onPress={() => setFilterOpen(true)}
                style={[
                  styles.filterButton,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ]}>
                <Text style={[styles.filterButtonText, { color: colors.text }]}>
                  ⚙ FILTRER{filterCount < ALL_TYPES.length ? ` (${filterCount})` : ''}
                </Text>
              </Pressable>
            </View>
          }
        />
      </View>
      <SectionList
        style={{ backgroundColor: colors.background }}
        contentContainerStyle={styles.content}
        sections={sections}
        keyExtractor={(item) => item.key}
        stickySectionHeadersEnabled
        onRefresh={onRefresh}
        refreshing={isRefreshing}
        ListEmptyComponent={
          isLoading ? null : (
            <EmptyState
              title="RIEN À AFFICHER"
              subtitle="Aucun événement pour ces filtres. Notez vos premières actions depuis l'écran Maison."
            />
          )
        }
        renderSectionHeader={({ section }) => (
          <View style={[styles.dayHeader, { backgroundColor: colors.background }]}>
            {/* Tap on the date → free note for the day, shown right
                next to it (one line max, ellipsized). */}
            <Pressable
              onPress={() => {
                setNoteEditor({ dayKey: section.dayKey, title: section.title });
                setNoteDraft(dayNotes[section.dayKey]?.content ?? '');
              }}
              hitSlop={6}
              style={[styles.dayChip, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={[styles.dayChipText, { color: colors.text }]}>
                {section.title.toUpperCase()}
              </Text>
            </Pressable>
            {dayNotes[section.dayKey] ? (
              <Text
                style={[styles.dayNoteText, { color: colors.textSecondary }]}
                numberOfLines={1}>
                📍 {dayNotes[section.dayKey].content}
              </Text>
            ) : null}
          </View>
        )}
        renderItem={({ item }) => <FeedRow item={item} onDelete={() => deleteItem(item)} />}
      />

      {/* COPY: pick the period before filling the clipboard */}
      <PixelDialog
        visible={copyOpen}
        onRequestClose={() => setCopyOpen(false)}
        title="⧉ COPIER LE JOURNAL"
        topOffset={insets.top + 40}>
        <DialogLabel>QUELLE PÉRIODE ?</DialogLabel>
        {COPY_RANGES.map((range) => (
          <View key={range.label} style={styles.copyRow}>
            <Chip
              label={range.label.toUpperCase()}
              selected={false}
              onPress={() => copyRange(range)}
            />
          </View>
        ))}
        <Pressable onPress={() => setCopyOpen(false)} hitSlop={8} style={styles.copyClose}>
          <Text style={[styles.copyCloseText, { color: colors.textSecondary }]}>FERMER</Text>
        </Pressable>
      </PixelDialog>

      {/* Filters: select the events to show */}
      <PixelDialog
        visible={filterOpen}
        onRequestClose={() => setFilterOpen(false)}
        title="⚙ FILTRER LE JOURNAL"
        topOffset={insets.top + 40}>
        <DialogLabel>AFFICHER…</DialogLabel>
        {[0, 2, 4, 6, 8].map((i) => (
          <View key={i} style={styles.filterRow}>
            {EVENT_DEFS.slice(i, i + 2).map(({ type, emoji, label }) => (
              <Chip
                key={type}
                emoji={emoji}
                label={label}
                selected={enabled.includes(type)}
                onPress={() => toggleType(type)}
              />
            ))}
          </View>
        ))}
        <DialogButtons
          cancelLabel="TOUT"
          confirmLabel="OK !"
          onCancel={() => setEnabled(ALL_TYPES)}
          onConfirm={() => setFilterOpen(false)}
        />
      </PixelDialog>

      {/* Day note: free text attached to the day (where Boubou was…) */}
      <PixelDialog
        visible={!!noteEditor}
        onRequestClose={() => setNoteEditor(null)}
        title={`✏️ ${(noteEditor?.title ?? '').toUpperCase()}`}
        topOffset={insets.top + 40}>
        <DialogLabel>NOTE DE LA JOURNÉE (LIEU, CONTEXTE…)</DialogLabel>
        <DialogNotes
          value={noteDraft}
          onChangeText={setNoteDraft}
          placeholder="Ex. Boubou chez les parents de Greg…"
        />
        <DialogButtons
          onCancel={() => setNoteEditor(null)}
          onConfirm={saveDayNote}
          confirmLabel="ENREGISTRER"
        />
      </PixelDialog>
    </View>
  );
}

/**
 * Unified journal row: two lines (emoji + times, then the info),
 * solid background without border, % calm on the right for alone
 * sessions only. Tap → detail, swipe → delete.
 */
function FeedRow({ item, onDelete }: { item: FeedItem; onDelete: () => void }) {
  const colors = useTheme();
  return (
    <SwipeableRow onDelete={onDelete}>
      <Link href={item.href} asChild>
        <Pressable
          style={({ pressed }) =>
            // Link asChild (Slot) rejects style arrays — return a flattened object.
            StyleSheet.flatten([
              styles.row,
              { backgroundColor: colors.cardAlt, opacity: pressed ? 0.7 : 1 },
            ])
          }>
          <View style={styles.rowHeader}>
            <Text style={[styles.rowTitle, { color: colors.text }]}>{item.title}</Text>
            {item.calmPercent != null ? (
              <Text
                style={[
                  styles.calm,
                  {
                    color:
                      item.calmPercent >= CALM_SUCCESS_PERCENT ? colors.success : colors.danger,
                  },
                ]}>
                {Math.round(item.calmPercent)}%
              </Text>
            ) : null}
          </View>
          <Text style={[styles.rowDetail, { color: colors.textSecondary }]} numberOfLines={1}>
            {item.detail}
          </Text>
        </Pressable>
      </Link>
    </SwipeableRow>
  );
}

/** Width of the DELETE button + its margin (for the slide-in). */
const DELETE_WIDTH = 104 + Spacing.sm;

/**
 * DELETE button that SLIDES in from the right edge following the finger
 * (instead of simply being revealed under the row).
 */
function DeleteAction({
  drag,
  onDelete,
}: {
  drag: SharedValue<number>;
  onDelete: () => void;
}) {
  const colors = useTheme();
  const slideIn = useAnimatedStyle(() => ({
    transform: [{ translateX: drag.value + DELETE_WIDTH }],
  }));
  return (
    <Animated.View style={slideIn}>
      <Pressable
        onPress={onDelete}
        style={[
          styles.deleteAction,
          { backgroundColor: colors.danger, borderColor: colors.border },
        ]}>
        <Text style={[styles.deleteText, { color: colors.accentText }]}>SUPPRIMER</Text>
      </Pressable>
    </Animated.View>
  );
}

/** Swipe left → pixel DELETE button. */
function SwipeableRow({
  onDelete,
  children,
}: {
  onDelete: () => void;
  children: React.ReactNode;
}) {
  return (
    <Animated.View exiting={FadeOut.duration(160)} style={styles.rowWrapper}>
      <ReanimatedSwipeable
        friction={2}
        rightThreshold={40}
        overshootRight={false}
        renderRightActions={(_progress, drag) => (
          <DeleteAction drag={drag} onDelete={onDelete} />
        )}>
        {children}
      </ReanimatedSwipeable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  titleWrap: {
    paddingHorizontal: Spacing.md,
  },
  headerButtons: {
    flexDirection: 'row',
    gap: 6,
  },
  filterButton: {
    borderWidth: 2,
    borderRadius: 2,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  filterButtonText: {
    fontSize: 8,
  },
  filterRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  // One period per row (the Chip is flex: 1).
  copyRow: {
    flexDirection: 'row',
  },
  copyClose: {
    alignSelf: 'center',
    paddingTop: 4,
  },
  copyCloseText: {
    fontSize: 8,
  },
  content: {
    padding: Spacing.md,
    paddingTop: Spacing.xs,
    flexGrow: 1,
    paddingBottom: 24,
  },
  // Date + day note side by side (the note is ellipsized on 1 line).
  dayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
  },
  dayNoteText: {
    flex: 1,
    fontSize: 7,
    lineHeight: 12,
  },
  dayChip: {
    borderWidth: 2,
    borderRadius: 2,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  dayChipText: {
    fontSize: 8,
  },
  rowWrapper: {
    marginBottom: Spacing.sm,
  },
  // Two lines, solid background, no border.
  row: {
    borderRadius: 2,
    paddingHorizontal: Spacing.md,
    paddingVertical: 12,
    justifyContent: 'center',
    gap: 6,
  },
  rowHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  rowTitle: {
    fontSize: 10,
    flexShrink: 1,
  },
  // The calm percentage, large (alone sessions only).
  calm: {
    fontSize: 14,
  },
  rowDetail: {
    fontSize: 7,
    lineHeight: 12,
  },
  deleteAction: {
    flex: 1,
    width: 104,
    marginLeft: Spacing.sm,
    borderWidth: 3,
    borderRadius: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteText: {
    fontSize: 8,
  },
});
