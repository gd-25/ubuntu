import DateTimePicker from '@react-native-community/datetimepicker';
import * as Haptics from 'expo-haptics';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useColorScheme,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ClipButton, EpisodeRow } from '@/components/episode-row';
import { EpisodeTimeline } from '@/components/episode-timeline';
import {
  Chip,
  DialogButtons,
  DialogLabel,
  DialogNotes,
  PixelDialog,
} from '@/components/home/pixel-dialog';
import {
  DepartureStateRow,
  HumanLocationRow,
  locationRowTitle,
  ParticipantsRow,
} from '@/components/home/solo-picker';
import { Text, TextInput } from '@/components/text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  episodeDurationSeconds,
  formatDateTime,
  formatDuration,
  formatTime,
  formatVolume,
  OBSERVED_LABELS,
} from '@/lib/format';
import { supabase } from '@/lib/supabase';
import type {
  AmbientNoise,
  DepartureState,
  EpisodeKind,
  HumanLocation,
  ObservedEvent,
  Session,
  SessionSummary,
  Tag,
  VocalEpisode,
} from '@/lib/types';

/** What can be added after the fact: a vocalization or an observation. */
type AddKind = EpisodeKind | 'sit' | 'down';

const KINDS: { value: AddKind; label: string }[] = [
  { value: 'whine', label: 'GÉMISSEMENT' },
  { value: 'bark', label: 'ABOIEMENT' },
  { value: 'howl', label: 'HURLEMENT' },
];

const OBS_KINDS: { value: AddKind; label: string }[] = [
  { value: 'sit', label: '🐩 ASSIS' },
  { value: 'down', label: '🛏 COUCHÉ' },
];

const EPISODE_DURATIONS = [
  { seconds: 5, label: '5 S' },
  { seconds: 10, label: '10 S' },
  { seconds: 20, label: '20 S' },
  { seconds: 30, label: '30 S' },
  { seconds: 60, label: '1 MIN' },
  { seconds: 120, label: '2 MIN' },
] as const;

/**
 * Detail of an alone session, as a bottom sheet (like the detail of the
 * other journal entries): vocalization timeline, the two useful stats
 * (+ the duration), inline particulars and notes. A discreet button
 * opens the modal to add an episode the agent missed.
 */
export default function SessionDetailScreen() {
  const colors = useTheme();
  const router = useRouter();
  const scheme = useColorScheme();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();

  const [session, setSession] = useState<Session | null>(null);
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  // Share of the session actually covered by the camera (0..1), from the
  // agent's "listening" heartbeats. null = unknown (request failed).
  const [coverage, setCoverage] = useState<number | null>(null);
  const [episodes, setEpisodes] = useState<VocalEpisode[]>([]);
  /** Observations (sit, down, relief, panic) of the session. */
  const [observations, setObservations] = useState<ObservedEvent[]>([]);
  /** Noises heard during the session but not kept by the agent. */
  const [noises, setNoises] = useState<AmbientNoise[]>([]);
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [tags, setTags] = useState<Tag[]>([]);
  const [selectedTagIds, setSelectedTagIds] = useState<Set<string>>(new Set());
  const [notes, setNotes] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  // Right edge of the timeline for an ongoing session — refreshed by the
  // 15 s live interval below (static once the session is closed).
  const [nowMs, setNowMs] = useState(() => Date.now());

  // "Add an episode" modal (same UI as the Home modals).
  const [episodeOpen, setEpisodeOpen] = useState(false);
  const [episodeKind, setEpisodeKind] = useState<AddKind>('whine');
  const [episodeTime, setEpisodeTime] = useState<Date>(new Date());
  const [episodeSeconds, setEpisodeSeconds] = useState<number>(10);
  const [isAddingEpisode, setIsAddingEpisode] = useState(false);

  // "New particular" modal (list also editable in Settings).
  const [tagOpen, setTagOpen] = useState(false);
  const [tagLabel, setTagLabel] = useState('');

  const fetchEpisodesAndSummary = useCallback(async () => {
    if (!id) return;
    const [episodesRes, summaryRes, obsRes] = await Promise.all([
      supabase
        .from('vocal_episodes')
        .select('*')
        .eq('session_id', id)
        .order('started_at', { ascending: true }),
      supabase.from('session_summaries').select('*').eq('session_id', id).maybeSingle(),
      supabase
        .from('observed_events')
        .select('*')
        .eq('session_id', id)
        .order('at', { ascending: true }),
    ]);
    setEpisodes((episodesRes.data as VocalEpisode[] | null) ?? []);
    setSummary(summaryRes.data as SessionSummary | null);
    setObservations((obsRes.data as ObservedEvent[] | null) ?? []);
  }, [id]);

  /** Session noises: attached by TIME RANGE (the agent does not know
      the session id when it records them). */
  const fetchNoises = useCallback(
    async (row: Session) => {
      const endMs = row.ended_at ? new Date(row.ended_at).getTime() : Date.now();
      const { data, error } = await supabase
        .from('ambient_noises')
        .select('*')
        .eq('dog_id', row.dog_id)
        .eq('promoted', false)
        .gte('started_at', row.started_at)
        .lte('started_at', new Date(endMs).toISOString())
        .order('started_at', { ascending: true });
      if (error) {
        console.warn('Could not load other noises:', error.message);
        return;
      }
      setNoises((data as AmbientNoise[] | null) ?? []);
    },
    []
  );

  useEffect(() => {
    if (!id) return;
    let ignore = false;
    (async () => {
      const [sessionRes, summaryRes, episodesRes, sessionTagsRes, obsRes] = await Promise.all([
        supabase.from('sessions').select('*').eq('id', id).maybeSingle(),
        supabase.from('session_summaries').select('*').eq('session_id', id).maybeSingle(),
        supabase
          .from('vocal_episodes')
          .select('*')
          .eq('session_id', id)
          .order('started_at', { ascending: true }),
        supabase.from('session_tags').select('tag_id').eq('session_id', id),
        supabase
          .from('observed_events')
          .select('*')
          .eq('session_id', id)
          .order('at', { ascending: true }),
      ]);
      const row = sessionRes.data as Session | null;
      let tagRows: Tag[] = [];
      // Camera coverage: the agent's "listening" heartbeats during the
      // session (75 s margin after the end; a heartbeat summarizes the minute
      // just elapsed). null if the request fails: no false alarm is shown.
      let cov: number | null = null;
      if (row) {
        const [tagsRes, beatsRes] = await Promise.all([
          supabase
            .from('tags')
            .select('*')
            .eq('dog_id', row.dog_id)
            .order('created_at', { ascending: true }),
          supabase
            .from('agent_heartbeats')
            .select('status')
            .eq('dog_id', row.dog_id)
            .gte('at', row.started_at)
            .lte(
              'at',
              new Date(
                (row.ended_at ? new Date(row.ended_at).getTime() : Date.now()) + 75_000
              ).toISOString()
            ),
        ]);
        tagRows = (tagsRes.data as Tag[] | null) ?? [];
        if (!beatsRes.error && beatsRes.data) {
          const endMs = row.ended_at ? new Date(row.ended_at).getTime() : Date.now();
          const minutes = Math.max(
            1,
            Math.round((endMs - new Date(row.started_at).getTime()) / 60_000)
          );
          const listening = beatsRes.data.filter((b) => b.status === 'listening').length;
          cov = Math.min(1, listening / minutes);
        }
      }
      if (ignore) return;
      setSession(row);
      setCoverage(cov);
      setNotes(row?.notes ?? '');
      setSummary(summaryRes.data as SessionSummary | null);
      setEpisodes((episodesRes.data as VocalEpisode[] | null) ?? []);
      setObservations((obsRes.data as ObservedEvent[] | null) ?? []);
      setTags(tagRows);
      setSelectedTagIds(
        new Set(((sessionTagsRes.data as { tag_id: string }[] | null) ?? []).map((t) => t.tag_id))
      );
      if (row) setEpisodeTime(new Date(row.started_at));
      setIsLoading(false);
      if (row) fetchNoises(row);
    })();
    return () => {
      ignore = true;
    };
  }, [id, fetchNoises]);

  // Session still RUNNING (opened from the live panel): episodes
  // keep arriving; light refetch + right edge of the timeline every
  // 15 s, without reloading the whole screen (notes being typed
  // would be overwritten otherwise).
  useEffect(() => {
    if (!session || session.ended_at) return;
    const interval = setInterval(() => {
      setNowMs(Date.now());
      fetchEpisodesAndSummary();
    }, 15_000);
    return () => clearInterval(interval);
  }, [session, fetchEpisodesAndSummary]);

  const toggleTag = async (tag: Tag) => {
    if (!session) return;
    const isSelected = selectedTagIds.has(tag.id);
    // Optimistic: update the UI, then roll back if the request fails.
    setSelectedTagIds((prev) => {
      const next = new Set(prev);
      if (isSelected) next.delete(tag.id);
      else next.add(tag.id);
      return next;
    });
    const { error } = isSelected
      ? await supabase
          .from('session_tags')
          .delete()
          .eq('session_id', session.id)
          .eq('tag_id', tag.id)
      : await supabase.from('session_tags').insert({ session_id: session.id, tag_id: tag.id });
    if (error) {
      setSelectedTagIds((prev) => {
        const next = new Set(prev);
        if (isSelected) next.add(tag.id);
        else next.delete(tag.id);
        return next;
      });
      Alert.alert('Erreur', `Impossible de modifier la particularité : ${error.message}`);
    }
  };

  const addTag = async () => {
    if (!session || !tagLabel.trim()) return;
    const { data, error } = await supabase
      .from('tags')
      .insert({ dog_id: session.dog_id, label: tagLabel.trim() })
      .select()
      .single();
    if (error) {
      Alert.alert('Erreur', `Particularité non créée : ${error.message}`);
      return;
    }
    const tag = data as Tag;
    setTags((prev) => [...prev, tag]);
    setTagOpen(false);
    setTagLabel('');
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    // The new particular is checked for this session right away.
    toggleTag(tag);
  };

  const addEpisode = async () => {
    if (!session) return;
    // The chosen time applies to the DAY the session started.
    const start = new Date(session.started_at);
    start.setHours(episodeTime.getHours(), episodeTime.getMinutes(), 0, 0);
    setIsAddingEpisode(true);
    // Sit / down: a one-off observation, not a vocalization.
    const { error } =
      episodeKind === 'sit' || episodeKind === 'down'
        ? await supabase.from('observed_events').insert({
            dog_id: session.dog_id,
            session_id: session.id,
            kind: episodeKind,
            at: start.toISOString(),
          })
        : await supabase.from('vocal_episodes').insert({
            dog_id: session.dog_id,
            session_id: session.id,
            started_at: start.toISOString(),
            ended_at: new Date(start.getTime() + episodeSeconds * 1000).toISOString(),
            kind: episodeKind,
            source: 'manual',
          });
    setIsAddingEpisode(false);
    if (error) {
      Alert.alert('Erreur', `Ajout impossible : ${error.message}`);
      return;
    }
    setEpisodeOpen(false);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    // The timeline and stats (session_summaries view) are recomputed.
    fetchEpisodesAndSummary();
  };

  /**
   * "That was a whine": the noise becomes a real vocalization (with
   * its clip, which then escapes the 30-day purge) and the row stays
   * in the database marked `promoted`; it records a whine missed by
   * the agent, raw material for the future YAMNet recalibration.
   */
  const promoteNoise = async (noise: AmbientNoise) => {
    if (!session) return;
    setPromotingId(noise.id);
    const { data, error } = await supabase
      .from('vocal_episodes')
      .insert({
        dog_id: session.dog_id,
        session_id: session.id,
        started_at: noise.started_at,
        ended_at: noise.ended_at,
        kind: 'whine',
        source: 'manual',
        peak_rms: noise.peak_rms,
        clip_path: noise.clip_path,
      })
      .select()
      .single();
    if (error) {
      setPromotingId(null);
      Alert.alert('Erreur', `Promotion impossible : ${error.message}`);
      return;
    }
    const episode = data as VocalEpisode;
    const { error: markError } = await supabase
      .from('ambient_noises')
      .update({ promoted: true, promoted_episode_id: episode.id })
      .eq('id', noise.id);
    setPromotingId(null);
    if (markError) {
      Alert.alert('Erreur', `Bruit non marqué : ${markError.message}`);
      return;
    }
    setNoises((prev) => prev.filter((n) => n.id !== noise.id));
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    fetchEpisodesAndSummary();
  };

  const deleteObservation = (obs: ObservedEvent) => {
    Alert.alert('Supprimer ?', 'Cette observation sera retirée de la session.', [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Supprimer',
        style: 'destructive',
        onPress: async () => {
          const { error } = await supabase.from('observed_events').delete().eq('id', obs.id);
          if (error) {
            Alert.alert('Erreur', `Suppression impossible : ${error.message}`);
            return;
          }
          setObservations((prev) => prev.filter((o) => o.id !== obs.id));
        },
      },
    ]);
  };

  // ------------- Departure info (state, where, who), editable after the fact

  const pickDepartureState = async (state: DepartureState) => {
    if (!session) return;
    Haptics.selectionAsync();
    const previous = session.departure_state;
    setSession({ ...session, departure_state: state });
    const { error } = await supabase
      .from('sessions')
      .update({ departure_state: state })
      .eq('id', session.id);
    if (error) {
      setSession((prev) => (prev ? { ...prev, departure_state: previous } : prev));
      Alert.alert('Erreur', `Modification impossible : ${error.message}`);
    }
  };

  /** Location of ONE participant (Fiona hallway, Greg downstairs…). */
  const pickHumanLocation = async (who: 'greg' | 'fiona', location: HumanLocation) => {
    if (!session) return;
    Haptics.selectionAsync();
    const key = `${who}_location` as const;
    const previous = session[key];
    setSession({ ...session, [key]: location });
    const { error } = await supabase
      .from('sessions')
      .update({ [key]: location })
      .eq('id', session.id);
    if (error) {
      setSession((prev) => (prev ? { ...prev, [key]: previous } : prev));
      Alert.alert('Erreur', `Modification impossible : ${error.message}`);
    }
  };

  const toggleParticipant = async (who: 'greg' | 'fiona') => {
    if (!session) return;
    const current = session.participants ?? ['greg', 'fiona'];
    const next = current.includes(who)
      ? current.filter((p) => p !== who)
      : [...current, who];
    if (next.length === 0) return;
    Haptics.selectionAsync();
    // An unchecked participant has no location: reset it to null.
    const patch = {
      participants: next,
      ...(next.includes('greg') ? {} : { greg_location: null }),
      ...(next.includes('fiona') ? {} : { fiona_location: null }),
    };
    const snapshot = session;
    setSession({ ...session, ...patch });
    const { error } = await supabase.from('sessions').update(patch).eq('id', session.id);
    if (error) {
      setSession(snapshot);
      Alert.alert('Erreur', `Modification impossible : ${error.message}`);
    }
  };

  /** Dismisses (or restores) an agent false positive: kept in the database with
      its clip (future YAMNet dataset), but out of the stats and timeline. */
  const toggleDismissed = async (episode: VocalEpisode) => {
    const next = !episode.dismissed;
    setEpisodes((prev) => prev.map((e) => (e.id === episode.id ? { ...e, dismissed: next } : e)));
    const { error } = await supabase
      .from('vocal_episodes')
      .update({ dismissed: next })
      .eq('id', episode.id);
    if (error) {
      setEpisodes((prev) =>
        prev.map((e) => (e.id === episode.id ? { ...e, dismissed: !next } : e))
      );
      Alert.alert('Erreur', `Modification impossible : ${error.message}`);
      return;
    }
    Haptics.selectionAsync();
    // The stats (session_summaries view) exclude dismissed episodes.
    fetchEpisodesAndSummary();
  };

  const deleteManualEpisode = (episode: VocalEpisode) => {
    Alert.alert('Supprimer ?', 'Cet épisode manuel sera retiré des statistiques.', [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Supprimer',
        style: 'destructive',
        onPress: async () => {
          const { error } = await supabase.from('vocal_episodes').delete().eq('id', episode.id);
          if (error) {
            Alert.alert('Erreur', `Suppression impossible : ${error.message}`);
            return;
          }
          fetchEpisodesAndSummary();
        },
      },
    ]);
  };

  const saveNotes = async () => {
    if (!session) return;
    setIsSaving(true);
    const { error } = await supabase
      .from('sessions')
      .update({ notes: notes.trim() || null })
      .eq('id', session.id);
    setIsSaving(false);
    if (error) {
      Alert.alert('Erreur', `Impossible d’enregistrer les notes : ${error.message}`);
      return;
    }
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  };

  if (isLoading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <ActivityIndicator />
      </View>
    );
  }

  if (!session) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <Text style={[styles.label, { color: colors.textSecondary }]}>SESSION INTROUVABLE</Text>
      </View>
    );
  }

  // Elapsed duration (until now if the session is running) and stats
  // derived from non-dismissed episodes: vocal, average volume, silences.
  const sessionStartMs = new Date(session.started_at).getTime();
  const sessionEndMs = session.ended_at ? new Date(session.ended_at).getTime() : nowMs;
  const elapsedSeconds = Math.max(1, (sessionEndMs - sessionStartMs) / 1000);
  const activeEpisodes = episodes.filter((e) => !e.dismissed);
  const vocalSeconds = activeEpisodes.reduce(
    (sum, e) => sum + episodeDurationSeconds(e.started_at, e.ended_at),
    0
  );
  const rmsValues = activeEpisodes
    .map((e) => e.peak_rms)
    .filter((v): v is number => v != null && v > 0);
  const avgRms = rmsValues.length
    ? rmsValues.reduce((a, b) => a + b, 0) / rmsValues.length
    : null;
  // Silences: start → 1st episode, between episodes, last → end/now.
  const silenceGaps: number[] = [];
  {
    let cursor = sessionStartMs;
    for (const e of activeEpisodes) {
      const from = new Date(e.started_at).getTime();
      if (from > cursor) silenceGaps.push((from - cursor) / 1000);
      cursor = Math.max(cursor, new Date(e.ended_at).getTime());
    }
    if (sessionEndMs > cursor) silenceGaps.push((sessionEndMs - cursor) / 1000);
  }
  const maxSilence = silenceGaps.length ? Math.max(...silenceGaps) : elapsedSeconds;
  const avgSilence = silenceGaps.length
    ? silenceGaps.reduce((a, b) => a + b, 0) / silenceGaps.length
    : elapsedSeconds;
  const calmPercent = Math.max(0, Math.min(100, 100 * (1 - vocalSeconds / elapsedSeconds)));

  // Same color code as the Journal: successful session (≥ 90 % calm)
  // → green dot, otherwise red.
  const titleDot = summary && summary.calm_percent >= 90 ? '🟢' : '🔴';

  // Episodes and observations merged, in chronological order.
  const timeline: { at: string; episode?: VocalEpisode; obs?: ObservedEvent }[] = [
    ...episodes.map((episode) => ({ at: episode.started_at, episode })),
    ...observations.map((obs) => ({ at: obs.at, obs })),
  ].sort((a, b) => (a.at < b.at ? -1 : 1));

  const participants = session.participants ?? ['greg', 'fiona'];

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}
      // The notes input lives at the very bottom of the sheet: when the keyboard
      // opens, the ScrollView moves up to keep the field visible.
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled">
      <Text style={[styles.title, { color: colors.text }]}>
        {titleDot} {formatDateTime(session.started_at).toUpperCase()}
      </Text>
      <Text style={[styles.label, { color: colors.textSecondary }]}>
        {session.ended_at ? `TERMINÉE À ${formatTime(session.ended_at)}` : 'EN COURS'}
        {session.kind === 'night'
          ? ' · NUIT (SANS VIDÉO)'
          : session.is_exercise === false
            ? ' · SUBIE'
            : ''}
      </Text>

      {/* ---------------------------------------------- Stats (2 × 3) */}
      <View style={styles.statRow}>
        <StatBox label="DURÉE TOTALE" value={formatDuration(elapsedSeconds)} />
        <StatBox label="VOCAL" value={formatDuration(vocalSeconds)} />
        <StatBox label="VOL MOYEN" value={formatVolume(avgRms)?.replace('VOL ', '') ?? '—'} />
      </View>
      <View style={styles.statRow}>
        <StatBox label="SILENCE MOYEN" value={formatDuration(avgSilence)} />
        <StatBox label="SILENCE MAX" value={formatDuration(maxSilence)} />
        <StatBox
          label="% CALME"
          value={coverage === 0 ? '—' : `${Math.round(calmPercent)}%`}
          valueColor={
            coverage !== 0 ? (calmPercent >= 90 ? colors.success : colors.danger) : undefined
          }
        />
      </View>

      {/* Camera silent or only partly listening: say so rather than
          showing a "100 % calm" that rests on nothing. */}
      {coverage !== null && coverage < 0.8 ? (
        <View
          style={[
            styles.cameraWarning,
            { borderColor: colors.danger, backgroundColor: colors.card },
          ]}>
          <Text style={[styles.cameraWarningText, { color: colors.danger }]}>
            {coverage === 0
              ? '📵 CAMÉRA MUETTE PENDANT CETTE SESSION — VOCALISES NON SURVEILLÉES'
              : `⚠️ CAMÉRA À L'ÉCOUTE SEULEMENT ${Math.round(coverage * 100)}% DE LA SESSION`}
          </Text>
        </View>
      ) : null}

      {/* ---------------------------------------------------- Timeline */}
      <DialogLabel>CHRONOLOGIE</DialogLabel>
      <EpisodeTimeline
        episodes={episodes.filter((e) => !e.dismissed)}
        sessionStart={session.started_at}
        sessionEnd={session.ended_at}
        nowMs={nowMs}
      />

      {/* ------ Episode AND observation details, in chronological order */}
      {timeline.map(({ episode, obs }) => {
        return episode ? (
          <EpisodeRow key={episode.id} episode={episode}>
            {episode.source === 'manual' ? (
              <Pressable onPress={() => deleteManualEpisode(episode)} hitSlop={8}>
                <Text style={[styles.episodeDelete, { color: colors.danger }]}>✕</Text>
              </Pressable>
            ) : (
              <Pressable onPress={() => toggleDismissed(episode)} hitSlop={8}>
                <Text
                  style={[
                    styles.episodeAction,
                    { color: episode.dismissed ? colors.accent : colors.danger },
                  ]}>
                  {episode.dismissed ? 'RESTAURER' : 'ÉCARTER'}
                </Text>
              </Pressable>
            )}
          </EpisodeRow>
        ) : obs ? (
          <View key={obs.id} style={styles.episodeRow}>
            <Text style={[styles.episodeText, { color: colors.text }]}>
              {formatTime(obs.at)} · {(OBSERVED_LABELS[obs.kind] ?? obs.kind).toUpperCase()}
            </Text>
            <Pressable onPress={() => deleteObservation(obs)} hitSlop={8}>
              <Text style={[styles.episodeDelete, { color: colors.danger }]}>✕</Text>
            </Pressable>
          </View>
        ) : null;
      })}
      {episodes.length === 0 ? (
        <Text style={[styles.episodeText, { color: colors.textSecondary }]}>
          {coverage === 0
            ? 'CAMÉRA MUETTE — IMPOSSIBLE DE SAVOIR S’IL Y A EU DES VOCALISES'
            : 'AUCUNE VOCALISE PENDANT CETTE SESSION 🎉'}
        </Text>
      ) : null}
      <Pressable onPress={() => setEpisodeOpen(true)} hitSlop={6} style={styles.addEpisode}>
        <Text style={[styles.addEpisodeText, { color: colors.accent }]}>
          ＋ AJOUTER UN ÉPISODE
        </Text>
      </Pressable>

      {/* -------------------------------------------------- Particulars */}
      <DialogLabel>PARTICULARITÉS</DialogLabel>
      <View style={styles.tagRow}>
        {tags.map((tag) => {
          const selected = selectedTagIds.has(tag.id);
          return (
            <Pressable
              key={tag.id}
              onPress={() => toggleTag(tag)}
              style={[
                styles.tagChip,
                {
                  backgroundColor: selected ? colors.accent : colors.card,
                  borderColor: colors.border,
                },
              ]}>
              <Text
                style={[styles.tagChipText, { color: selected ? colors.accentText : colors.text }]}>
                {tag.label.toUpperCase()}
              </Text>
            </Pressable>
          );
        })}
        <Pressable
          onPress={() => setTagOpen(true)}
          style={[styles.tagChip, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.tagChipText, { color: colors.accent }]}>＋</Text>
        </Pressable>
      </View>

      {/* --------- Departure info: exactly the same sections as the
          start modal (SoloPicker), editable after the fact.
          One location row PER participant (old sessions
          without a per-person value fall back to the old single field). */}
      {/* Night sessions: nobody left, no departure to describe. */}
      {session.kind !== 'night' ? (
        <>
          <DepartureStateRow value={session.departure_state} onPick={pickDepartureState} />
          <ParticipantsRow
            title="QUI PARTICIPAIT ?"
            value={participants}
            onToggle={toggleParticipant}
          />
          {(['fiona', 'greg'] as const)
            .filter((p) => participants.includes(p))
            .map((p) => (
              <HumanLocationRow
                key={p}
                title={locationRowTitle(p, true)}
                person={p}
                value={session[`${p}_location`] ?? session.human_location}
                onPick={(location) => pickHumanLocation(p, location)}
              />
            ))}
        </>
      ) : null}

      {/* ------------------------------------------------------- Notes */}
      <DialogLabel>NOTES</DialogLabel>
      <DialogNotes
        value={notes}
        onChangeText={setNotes}
        placeholder="Contexte, météo, promenade avant le départ…"
      />
      <Pressable
        onPress={saveNotes}
        disabled={isSaving}
        style={[
          styles.saveButton,
          { backgroundColor: colors.accent, borderColor: colors.border, opacity: isSaving ? 0.5 : 1 },
        ]}>
        <Text style={[styles.saveButtonText, { color: colors.accentText }]}>ENREGISTRER</Text>
      </Pressable>

      {/* -------------------------- Debrief by the AI expert (🧠 tab) */}
      <Pressable
        onPress={() =>
          router.push({
            pathname: '/chat/[id]',
            params: {
              id: 'new',
              ask: `Analyse en détail ma session de solitude du ${formatDateTime(session.started_at)} (id ${session.id}) : déroulé des vocalises, moments critiques, le retour, et ce qu'on peut améliorer la prochaine fois.`,
            },
          })
        }
        style={[styles.expertButton, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Text style={[styles.expertButtonText, { color: colors.text }]}>
          🧠 ANALYSER AVEC L&apos;EXPERT
        </Text>
      </Pressable>

      {/* ------------------------------- Other noises (at the very bottom) -----
          Everything the camera heard without the agent seeing a
          vocalization in it: very quiet whines fall below the threshold.
          A tap on COUINEMENT moves them up into the timeline. */}
      <DialogLabel>AUTRES BRUITS</DialogLabel>
      <Text style={[styles.noiseHelp, { color: colors.textSecondary }]}>
        Bruits entendus pendant la session sans être retenus comme vocalises. Écoutez le clip : si
        c&apos;en était une, COUINEMENT la remonte plus haut et garde la vidéo.
      </Text>
      {noises.length === 0 ? (
        <Text style={[styles.episodeText, { color: colors.textSecondary }]}>
          AUCUN AUTRE BRUIT ENREGISTRÉ (CONSERVÉS 30 JOURS)
        </Text>
      ) : null}
      {noises.map((noise) => (
        <View key={noise.id} style={styles.episodeRow}>
          <Text style={[styles.episodeText, { color: colors.textSecondary }]}>
            {formatTime(noise.started_at)} ·{' '}
            {formatDuration(episodeDurationSeconds(noise.started_at, noise.ended_at))}
            {formatVolume(noise.peak_rms) ? ` · ${formatVolume(noise.peak_rms)}` : ''}
            {noise.top_label ? ` · ${noise.top_label.toUpperCase()}` : ''}
          </Text>
          {noise.clip_path ? <ClipButton clipPath={noise.clip_path} /> : null}
          <Pressable
            onPress={() => promoteNoise(noise)}
            disabled={promotingId === noise.id}
            hitSlop={8}>
            <Text
              style={[
                styles.episodeAction,
                { color: colors.accent, opacity: promotingId === noise.id ? 0.4 : 1 },
              ]}>
              COUINEMENT
            </Text>
          </Pressable>
        </View>
      ))}

      {/* --------------------------- "Add an episode" modal ------- */}
      <PixelDialog
        visible={episodeOpen}
        onRequestClose={() => setEpisodeOpen(false)}
        title="🎤 AJOUTER UN ÉPISODE"
        topOffset={insets.top + 40}>
        <DialogLabel>UNE VOCALISE RATÉE PAR L&apos;AGENT, OU UNE OBSERVATION…</DialogLabel>
        <View style={styles.row}>
          {KINDS.map(({ value, label }) => (
            <Chip
              key={value}
              label={label}
              selected={episodeKind === value}
              onPress={() => setEpisodeKind(value)}
            />
          ))}
        </View>
        <View style={styles.row}>
          {OBS_KINDS.map(({ value, label }) => (
            <Chip
              key={value}
              label={label}
              selected={episodeKind === value}
              onPress={() => setEpisodeKind(value)}
            />
          ))}
        </View>
        <View style={styles.timeRow}>
          <View style={styles.timeCol}>
            <DialogLabel>HEURE</DialogLabel>
            <DateTimePicker
              value={episodeTime}
              mode="time"
              display="compact"
              themeVariant={scheme === 'dark' ? 'dark' : 'light'}
              onChange={(_, date) => {
                if (date) setEpisodeTime(date);
              }}
            />
          </View>
        </View>
        {/* An observation (sit/down) is a one-off: no duration. */}
        {episodeKind !== 'sit' && episodeKind !== 'down' ? (
          <>
            <DialogLabel>DURÉE</DialogLabel>
            {[0, 3].map((i) => (
              <View key={i} style={styles.row}>
                {EPISODE_DURATIONS.slice(i, i + 3).map(({ seconds, label }) => (
                  <Chip
                    key={seconds}
                    label={label}
                    selected={episodeSeconds === seconds}
                    onPress={() => setEpisodeSeconds(seconds)}
                  />
                ))}
              </View>
            ))}
          </>
        ) : null}
        <DialogButtons
          onCancel={() => setEpisodeOpen(false)}
          onConfirm={addEpisode}
          confirmLabel="AJOUTER"
          confirmDisabled={isAddingEpisode}
        />
      </PixelDialog>

      {/* ------------------------ "New particular" modal ------ */}
      <PixelDialog
        visible={tagOpen}
        onRequestClose={() => setTagOpen(false)}
        title="🏷 NOUVELLE PARTICULARITÉ"
        topOffset={insets.top + 40}>
        <DialogLabel>ELLE SERA COCHABLE SUR TOUTES LES SESSIONS</DialogLabel>
        <TextInput
          value={tagLabel}
          onChangeText={setTagLabel}
          placeholder="Ex. Tapis de léchage"
          placeholderTextColor={colors.textSecondary}
          autoFocus
          returnKeyType="done"
          onSubmitEditing={addTag}
          style={[
            styles.tagInput,
            { backgroundColor: colors.background, borderColor: colors.border, color: colors.text },
          ]}
        />
        <DialogButtons
          onCancel={() => {
            setTagOpen(false);
            setTagLabel('');
          }}
          onConfirm={addTag}
          confirmLabel="CRÉER"
          confirmDisabled={!tagLabel.trim()}
        />
      </PixelDialog>
    </ScrollView>
  );
}

/** Small pixel stat card (value + label). */
function StatBox({
  label,
  value,
  valueColor,
}: {
  label: string;
  value: string;
  valueColor?: string;
}) {
  const colors = useTheme();
  return (
    <View style={[styles.statBox, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <Text style={[styles.statValue, { color: valueColor ?? colors.text }]}>{value}</Text>
      <Text style={[styles.statLabel, { color: colors.textSecondary }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  content: {
    padding: Spacing.lg,
    gap: Spacing.sm,
    paddingBottom: 48,
  },
  title: {
    fontSize: 13,
    lineHeight: 20,
  },
  label: {
    fontSize: 8,
    marginBottom: 4,
  },
  statRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginTop: 2,
  },
  statBox: {
    flex: 1,
    borderWidth: 2,
    borderRadius: 2,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
    gap: 6,
  },
  statValue: {
    fontSize: 12,
  },
  statLabel: {
    fontSize: 6,
    textAlign: 'center',
  },
  cameraWarning: {
    borderWidth: 2,
    borderRadius: 2,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  cameraWarningText: {
    fontSize: 7,
    lineHeight: 11,
  },
  episodeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  episodeText: {
    fontSize: 7,
    lineHeight: 11,
    flex: 1,
    flexShrink: 1,
  },
  episodeDelete: {
    fontSize: 10,
  },
  episodeAction: {
    fontSize: 7,
  },
  noiseHelp: {
    fontSize: 6.5,
    lineHeight: 11,
  },
  addEpisode: {
    alignSelf: 'flex-end',
    paddingVertical: 4,
  },
  addEpisodeText: {
    fontSize: 8,
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  tagChip: {
    borderWidth: 2,
    borderRadius: 2,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  tagChipText: {
    fontSize: 8,
  },
  row: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  timeRow: {
    flexDirection: 'row',
    marginTop: 2,
  },
  timeCol: {
    flex: 1,
    alignItems: 'flex-start',
    gap: 6,
  },
  tagInput: {
    borderWidth: 2,
    borderRadius: 2,
    padding: Spacing.sm,
    fontSize: 9,
  },
  saveButton: {
    borderWidth: 2,
    borderRadius: 2,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 2,
  },
  expertButton: {
    borderWidth: 2,
    borderRadius: 2,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: Spacing.sm,
  },
  expertButtonText: {
    fontSize: 9,
  },
  saveButtonText: {
    fontSize: 9,
  },
});
