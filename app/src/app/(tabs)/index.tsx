import * as Haptics from 'expo-haptics';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Modal,
  Pressable,
  StyleSheet,
  View,
  useColorScheme,
} from 'react-native';
import Animated, { SlideInUp, SlideOutUp, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AvatarSprite, type AvatarSpots } from '@/components/avatar-sprite';
import { GridDots } from '@/components/grid-dots';
import { ActionGrid } from '@/components/home/action-grid';
import { CuesModal } from '@/components/home/cues-modal';
import { NightModal } from '@/components/home/night-modal';
import { FeedModal } from '@/components/home/feed-modal';
import { CareModal } from '@/components/home/care-modal';
import { OverallModal } from '@/components/home/overall-modal';
import { SessionPanel } from '@/components/home/session-panel';
import { SoloPicker } from '@/components/home/solo-picker';
import { OutingModal } from '@/components/home/outing-modal';
import { VelcroModal } from '@/components/home/velcro-modal';
import { HouseMap } from '@/components/house-map';
import { MapObject, type MapObjectKind } from '@/components/map-object';
import { StatusBadge, type AgentDisplayStatus } from '@/components/status-badge';
import { Text } from '@/components/text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  formatChrono,
  formatDuration,
  formatTime,
  OBSERVED_LABELS,
  secondsSince,
} from '@/lib/format';
import { DEFAULT_GOALS, fetchGoals, suggestTargetMinutes, type Goals } from '@/lib/goals';
import {
  BASKET_HOME,
  computeTransition,
  DEFAULT_POSITIONS,
  departureTypeOf,
  FURNITURE_SPOTS,
  isOnUbuntuMat,
  MAGNET_SPOTS,
  MAP_H,
  MAP_W,
  SLOTS,
  UBUNTU_MAT_SPOT,
  type Positions,
  type Spot,
} from '@/lib/house';
import { checkPositionNow, refreshSoloNudge, syncTrackingContext } from '@/lib/location';
import { supabase } from '@/lib/supabase';
import type {
  Activity,
  AgentHeartbeat,
  AvatarPosition,
  DepartureState,
  HumanLocation,
  ObjectPosition,
  ObservedKind,
  Person,
  Session,
  SessionSummary,
  Space,
  VocalEpisode,
} from '@/lib/types';
import { useDog } from '@/lib/use-dog';
import { syncWidget, syncWidgetConfig } from '@/lib/widget';

const HEARTBEAT_FRESH_SECONDS = 120;

const AVATARS: Record<Person, { source: number; w: number; h: number; z: number }> = {
  greg: { source: require('../../../assets/images/avatars/greg.png'), w: 22, h: 30, z: 10 },
  fiona: { source: require('../../../assets/images/avatars/fio.png'), w: 24, h: 32, z: 11 },
  ubuntu: { source: require('../../../assets/images/avatars/ubuntu.png'), w: 32, h: 34, z: 20 },
};

export default function HouseScreen() {
  const colors = useTheme();
  const scheme = useColorScheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { dog, person } = useDog();
  /** Nonce set by the /solo route (widget deep link): starts a session. */
  const { autosolo } = useLocalSearchParams<{ autosolo?: string }>();

  // --- Map state ---
  const [positions, setPositions] = useState<Positions>(DEFAULT_POSITIONS);
  const [draggingAvatar, setDraggingAvatar] = useState(false);
  /** Positions of movable objects (center, map units). */
  const [objectPos, setObjectPos] = useState<Record<MapObjectKind, Spot>>({
    mat: UBUNTU_MAT_SPOT,
    basket: BASKET_HOME,
  });
  /** Object being dragged (outdoor points are hidden meanwhile). */
  const [draggingObject, setDraggingObject] = useState<MapObjectKind | null>(null);
  // Resting positions of the three avatars (shared between sprites so
  // that no drop lands on an already occupied point).
  const avatarSpots = useSharedValue<AvatarSpots>({
    greg: SLOTS[DEFAULT_POSITIONS.greg].greg,
    fiona: SLOTS[DEFAULT_POSITIONS.fiona].fiona,
    ubuntu: SLOTS[DEFAULT_POSITIONS.ubuntu].ubuntu,
  });
  /** Is Ubuntu on his mat? (to count arrivals only) */
  const ubuntuOnMatRef = useRef(false);
  const [mapLayout, setMapLayout] = useState({ w: 0, h: 0 });

  // --- Live state (agent, session, walk) ---
  const [lastHeartbeat, setLastHeartbeat] = useState<AgentHeartbeat | null>(null);
  const [activeSession, setActiveSession] = useState<Session | null>(null);
  const [sessionEpisodes, setSessionEpisodes] = useState<VocalEpisode[]>([]);
  const [activeWalk, setActiveWalk] = useState<Activity | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // --- UI ---
  const [toast, setToast] = useState<string | null>(null);
  const [feedOpen, setFeedOpen] = useState(false);
  const [outingOpen, setOutingOpen] = useState(false);
  const [nightOpen, setNightOpen] = useState(false);
  /** Incremented on each fresh opening of Dodo (form reset). */
  const [nightOpenId, setNightOpenId] = useState(0);
  /** Moving the bed from Dodo: the modal reopens on drop. */
  const [basketPlacing, setBasketPlacing] = useState(false);
  const [cuesOpen, setCuesOpen] = useState(false);
  const [careOpen, setCareOpen] = useState(false);
  const [velcroOpen, setVelcroOpen] = useState(false);
  const [overallOpen, setOverallOpen] = useState(false);
  /** Departure-state mini-picker, shown right after the SOLO start. */
  const [soloPickerFor, setSoloPickerFor] = useState<string | null>(null);
  /** Today's counters for the goals (fake cues 10/d, Overall 1/d,
      alone minutes 15 min/d). */
  const [todayCues, setTodayCues] = useState(0);
  const [todayOveralls, setTodayOveralls] = useState(0);
  const [todaySoloMinutes, setTodaySoloMinutes] = useState(0);
  /** Daily goals (configurable in Settings). */
  const [goals, setGoals] = useState<Goals>(DEFAULT_GOALS);
  /** Suggested level for the next session (derived from the last 3). */
  const [suggestedTarget, setSuggestedTarget] = useState<number | null>(null);
  const [recap, setRecap] = useState<SessionSummary | null>(null);
  /** Exercise / unavoidable for the session that just ended (RECAP modal). */
  const [recapExercise, setRecapExercise] = useState(true);
  const [lastQuickLog, setLastQuickLog] = useState<string | null>(null);
  /** Incremented on each home fetch (iOS widget resync). */
  const [fetchTick, setFetchTick] = useState(0);
  /** Incremented each time the app returns to the foreground: triggers a
      refetch AND recreates the realtime channel (the websocket dies in the
      background without an error; the camera badge stayed "disconnected"
      until a round trip through Settings). */
  const [wakeTick, setWakeTick] = useState(0);

  // Refs for async callbacks (avoids stale closures).
  const positionsRef = useRef(positions);
  const objectPosRef = useRef(objectPos);
  const activeSessionRef = useRef(activeSession);
  const activeWalkRef = useRef(activeWalk);
  const suggestedTargetRef = useRef(suggestedTarget);
  useEffect(() => {
    positionsRef.current = positions;
    objectPosRef.current = objectPos;
    activeSessionRef.current = activeSession;
    activeWalkRef.current = activeWalk;
    suggestedTargetRef.current = suggestedTarget;
  }, [positions, objectPos, activeSession, activeWalk, suggestedTarget]);

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  // Auto-hiding toast.
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(timer);
  }, [toast]);

  // --------------------------------------------------------- iOS widget
  // Widget button config (dog_id + URL + edge function secret)
  // as soon as the dog is known; the session state is sent
  // via syncWidget below.
  useEffect(() => {
    if (dog) syncWidgetConfig(dog.id);
  }, [dog]);

  // ---------------------------------------------------- Localisation
  // Geofencing only reports crossings: measure again at
  // launch and each time the app returns to the foreground (wakeTick).
  useEffect(() => {
    if (!dog) return;
    syncTrackingContext(dog.id, person).then(() => checkPositionNow());
  }, [dog, person, wakeTick]);

  // ------------------------------------------------------------- Loading

  const fetchAll = useCallback(async () => {
    if (!dog) return null;
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const [
      posRes,
      objectRes,
      heartbeatRes,
      sessionRes,
      walkRes,
      cuesRes,
      overallRes,
      soloRes,
      dogGoals,
      nextTarget,
    ] = await Promise.all([
      supabase.from('avatar_positions').select('*').eq('dog_id', dog.id),
      supabase.from('object_positions').select('*').eq('dog_id', dog.id),
      supabase
        .from('agent_heartbeats')
        .select('*')
        .eq('dog_id', dog.id)
        .order('at', { ascending: false })
        .limit(1),
      supabase
        .from('sessions')
        .select('*')
        .eq('dog_id', dog.id)
        .is('ended_at', null)
        .order('started_at', { ascending: false })
        .limit(1),
      supabase
        .from('activities')
        .select('*')
        .eq('dog_id', dog.id)
        .eq('kind', 'walk')
        .is('ended_at', null)
        .order('at', { ascending: false })
        .limit(1),
      supabase
        .from('activities')
        .select('id', { count: 'exact', head: true })
        .eq('dog_id', dog.id)
        .eq('kind', 'fake_cue')
        .gte('at', todayStart.toISOString()),
      supabase
        .from('overall_sessions')
        .select('id', { count: 'exact', head: true })
        .eq('dog_id', dog.id)
        .gte('at', todayStart.toISOString()),
      supabase
        .from('sessions')
        .select('started_at, ended_at')
        .eq('dog_id', dog.id)
        .gte('started_at', todayStart.toISOString()),
      fetchGoals(dog.id),
      suggestTargetMinutes(dog.id),
    ]);

    const session = (sessionRes.data?.[0] as Session | undefined) ?? null;
    let episodes: VocalEpisode[] = [];
    if (session) {
      const { data } = await supabase
        .from('vocal_episodes')
        .select('*')
        .eq('session_id', session.id)
        .order('started_at', { ascending: true });
      episodes = (data as VocalEpisode[] | null) ?? [];
    }

    const positionRows = (posRes.data as AvatarPosition[] | null) ?? [];
    const nextPositions = { ...DEFAULT_POSITIONS };
    for (const row of positionRows) nextPositions[row.person] = row.space;

    // Objects: NEVER fall back to the default positions on a
    // network error (the mat/bed would teleport back home); only
    // replace the state if the request really answered.
    let nextObjects: Record<MapObjectKind, Spot> | null = null;
    if (!objectRes.error) {
      nextObjects = { mat: UBUNTU_MAT_SPOT, basket: BASKET_HOME };
      for (const row of (objectRes.data as ObjectPosition[] | null) ?? []) {
        nextObjects[row.object] = { x: Number(row.x), y: Number(row.y) };
      }
    }

    // Alone minutes accumulated today (running sessions included).
    const nowMs = Date.now();
    const soloSeconds = ((soloRes.data as { started_at: string; ended_at: string | null }[] | null) ?? [])
      .reduce((sum, s) => {
        const end = s.ended_at ? new Date(s.ended_at).getTime() : nowMs;
        return sum + Math.max(0, end - new Date(s.started_at).getTime()) / 1000;
      }, 0);

    return {
      positions: nextPositions,
      objects: nextObjects,
      heartbeat: (heartbeatRes.data?.[0] as AgentHeartbeat | undefined) ?? null,
      session,
      episodes,
      walk: (walkRes.data?.[0] as Activity | undefined) ?? null,
      todayCues: cuesRes.count ?? 0,
      todayOveralls: overallRes.count ?? 0,
      todaySoloMinutes: Math.round(soloSeconds / 60),
      goals: dogGoals,
      suggestedTarget: nextTarget,
    };
  }, [dog]);

  const applySnapshot = useCallback((snapshot: NonNullable<Awaited<ReturnType<typeof fetchAll>>>) => {
    setFetchTick((tick) => tick + 1);
    setPositions(snapshot.positions);
    if (snapshot.objects) setObjectPos(snapshot.objects);
    setLastHeartbeat(snapshot.heartbeat);
    setActiveSession(snapshot.session);
    setSessionEpisodes(snapshot.episodes);
    setActiveWalk(snapshot.walk);
    setTodayCues(snapshot.todayCues);
    setTodayOveralls(snapshot.todayOveralls);
    setTodaySoloMinutes(snapshot.todaySoloMinutes);
    setGoals(snapshot.goals);
    setSuggestedTarget(snapshot.suggestedTarget);
  }, []);

  useFocusEffect(
    useCallback(() => {
      let ignore = false;
      fetchAll().then((snapshot) => {
        if (!ignore && snapshot) applySnapshot(snapshot);
      });
      return () => {
        ignore = true;
      };
    }, [fetchAll, applySnapshot])
  );

  // Back to the foreground: immediate refetch (the focus effect does not
  // fire when the app returns from the background on the same screen).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setWakeTick((tick) => tick + 1);
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (wakeTick === 0) return;
    let ignore = false;
    fetchAll().then((snapshot) => {
      if (!ignore && snapshot) applySnapshot(snapshot);
    });
    return () => {
      ignore = true;
    };
  }, [wakeTick, fetchAll, applySnapshot]);

  // Safety net while the screen is open: if the realtime channel
  // dies silently, the camera badge and the timeline stay correct anyway
  // (last heartbeat + episodes of the running session every 30 s).
  useEffect(() => {
    if (!dog) return;
    const interval = setInterval(async () => {
      const { data } = await supabase
        .from('agent_heartbeats')
        .select('*')
        .eq('dog_id', dog.id)
        .order('at', { ascending: false })
        .limit(1);
      const heartbeat = (data?.[0] as AgentHeartbeat | undefined) ?? null;
      if (heartbeat) setLastHeartbeat(heartbeat);
      const session = activeSessionRef.current;
      if (session) {
        const { data: eps, error } = await supabase
          .from('vocal_episodes')
          .select('*')
          .eq('session_id', session.id)
          .order('started_at', { ascending: true });
        if (!error && eps) setSessionEpisodes(eps as VocalEpisode[]);
      }
    }, 30_000);
    return () => clearInterval(interval);
  }, [dog]);

  // ------------------------------------------------------------- Realtime

  useEffect(() => {
    if (!dog) return;
    // UNIQUE channel name per mount: on a remount (/solo deep link,
    // navigation), the old channel with the same name can still be subscribed and
    // Supabase refuses to attach callbacks to it ("after subscribe()").
    // `wakeTick` as a dependency: when back in the foreground, the background
    // websocket is often dead without an error; start from a fresh
    // channel rather than hoping for a silent reconnection.
    const channel = supabase
      .channel(`house-${dog.id}-${wakeTick}-${Date.now().toString(36)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'avatar_positions', filter: `dog_id=eq.${dog.id}` },
        (payload) => {
          const row = payload.new as AvatarPosition;
          if (!row?.person) return;
          setPositions((prev) => {
            if (prev[row.person] === row.space) return prev;
            // Moved from the other phone: the avatar goes back to
            // the zone anchor, so Ubuntu is no longer on his mat.
            if (row.person === 'ubuntu') ubuntuOnMatRef.current = false;
            return { ...prev, [row.person]: row.space };
          });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'object_positions', filter: `dog_id=eq.${dog.id}` },
        (payload) => {
          const row = payload.new as ObjectPosition;
          if (!row?.object) return;
          setObjectPos((prev) => ({ ...prev, [row.object]: { x: Number(row.x), y: Number(row.y) } }));
        }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'vocal_episodes', filter: `dog_id=eq.${dog.id}` },
        (payload) => {
          const episode = payload.new as VocalEpisode;
          setSessionEpisodes((prev) => {
            if (prev.some((e) => e.id === episode.id)) return prev;
            const session = activeSessionRef.current;
            if (!session || episode.session_id !== session.id) return prev;
            return [...prev, episode];
          });
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'vocal_episodes', filter: `dog_id=eq.${dog.id}` },
        (payload) => {
          const episode = payload.new as VocalEpisode;
          setSessionEpisodes((prev) => prev.map((e) => (e.id === episode.id ? episode : e)));
        }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'agent_heartbeats', filter: `dog_id=eq.${dog.id}` },
        (payload) => setLastHeartbeat(payload.new as AgentHeartbeat)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sessions', filter: `dog_id=eq.${dog.id}` },
        (payload) => {
          // Session opened/closed from the other phone → resync.
          const session = payload.new as Session;
          if (!session?.id) return;
          if (session.ended_at === null) {
            setActiveSession(session);
          } else {
            setActiveSession((prev) => (prev && prev.id === session.id ? null : prev));
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [dog, wakeTick]);

  // ------------------------------------------------------------- Actions

  const showToast = useCallback((message: string) => setToast(message), []);

  const persistPosition = useCallback(
    async (person: Person, space: Space) => {
      if (!dog) return;
      const { error } = await supabase.from('avatar_positions').upsert(
        { dog_id: dog.id, person, space, updated_at: new Date().toISOString() },
        { onConflict: 'dog_id,person' }
      );
      if (error) console.warn('Could not sync the position:', error.message);
    },
    [dog]
  );

  /** Ubuntu just arrived on his mat: record the visit. */
  const logMatVisit = useCallback(async () => {
    if (!dog) return;
    const { error } = await supabase
      .from('activities')
      .insert({ dog_id: dog.id, kind: 'mat', at: new Date().toISOString() });
    if (error) {
      console.warn('Mat visit not saved:', error.message);
      return;
    }
    showToast('🐾 TAPIS ! VISITE NOTÉE');
  }, [dog, showToast]);

  const startWalk = useCallback(async () => {
    if (!dog) return;
    const { data, error } = await supabase
      .from('activities')
      .insert({ dog_id: dog.id, kind: 'walk', at: new Date().toISOString() })
      .select()
      .single();
    if (error) {
      Alert.alert('Erreur', `Balade non enregistrée : ${error.message}`);
      return;
    }
    setActiveWalk(data as Activity);
    showToast('🚶 BALADE DÉMARRÉE !');
  }, [dog, showToast]);

  const endWalk = useCallback(async () => {
    if (!dog) return;
    let walk = activeWalkRef.current;
    if (!walk) {
      const { data } = await supabase
        .from('activities')
        .select('*')
        .eq('dog_id', dog.id)
        .eq('kind', 'walk')
        .is('ended_at', null)
        .order('at', { ascending: false })
        .limit(1);
      walk = (data?.[0] as Activity | undefined) ?? null;
    }
    if (!walk) return;
    const endedAt = new Date().toISOString();
    const { error } = await supabase
      .from('activities')
      .update({ ended_at: endedAt })
      .eq('id', walk.id);
    if (error) {
      Alert.alert('Erreur', `Fin de balade non enregistrée : ${error.message}`);
      return;
    }
    setActiveWalk(null);
    showToast(`🏠 RETOUR DE BALADE (${formatDuration(secondsSince(walk.at))})`);
  }, [dog, showToast]);

  // A started session is ALWAYS a real "alone" session: semi-alone/alone
  // is no longer inferred from the avatar positions.
  const startSession = useCallback(async () => {
    if (!dog || activeSessionRef.current) return;
    const { data, error } = await supabase
      .from('sessions')
      .insert({
        dog_id: dog.id,
        trigger: 'manual',
        started_at: new Date().toISOString(),
        solitude_type: 'away',
        departure_type: departureTypeOf(positionsRef.current),
        is_exercise: true,
        // The suggested level is sent as the default goal; the SoloPicker
        // lets you pick another one right after.
        target_minutes: suggestedTargetRef.current,
      })
      .select()
      .single();
    if (error) {
      Alert.alert('Erreur', `Session non démarrée : ${error.message}`);
      return;
    }
    const session = data as Session;
    setActiveSession(session);
    setSessionEpisodes([]);
    setRecap(null);
    // Ubuntu's state at departure is captured at time T, in a single tap.
    setSoloPickerFor(session.id);
    showToast('🔴 SESSION : UBUNTU SEUL À LA MAISON');
  }, [dog, showToast]);

  /** SOLO button: instant start, immediate haptic confirmation. */
  const startSolo = useCallback(() => {
    if (activeSessionRef.current) {
      showToast('⚠️ UNE SESSION EST DÉJÀ EN COURS');
      return;
    }
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    startSession();
  }, [startSession, showToast]);

  // Tap on the widget (no session running): the /solo deep link sets
  // a nonce; a session starts as soon as the dog is loaded.
  const handledAutosoloRef = useRef<string | null>(null);
  useEffect(() => {
    if (!autosolo || !dog || handledAutosoloRef.current === autosolo) return;
    handledAutosoloRef.current = autosolo;
    startSolo();
  }, [autosolo, dog, startSolo]);

  // The widget state (lock screen) follows the running session, today's
  // solo minutes and the goal. `fetchTick` forces a resync after
  // EVERY home fetch: without it, a session started from the
  // widget then deleted elsewhere leaves the widget stuck "in session"
  // (null → null, no dependency changes).
  useEffect(() => {
    syncWidget({
      sessionStartedAt: activeSession?.started_at ?? null,
      soloMinutes: todaySoloMinutes,
      soloGoal: goals.soloMinutes,
    });
    // Same moment: today's session suggestion is recomputed with
    // the fresh minutes (it is cancelled once the goal is reached).
    refreshSoloNudge({ soloMinutes: todaySoloMinutes, goalMinutes: goals.soloMinutes });
  }, [activeSession?.started_at, todaySoloMinutes, goals.soloMinutes, fetchTick]);

  /** Post-SOLO mini-picker, question 1: Ubuntu's state at departure.
      The panel stays open for question 2 (it closes by itself). */
  const pickDepartureState = useCallback(
    async (state: DepartureState) => {
      const sessionId = soloPickerFor;
      if (!sessionId) return;
      Haptics.selectionAsync();
      setActiveSession((prev) =>
        prev && prev.id === sessionId ? { ...prev, departure_state: state } : prev
      );
      const { error } = await supabase
        .from('sessions')
        .update({ departure_state: state })
        .eq('id', sessionId);
      if (error) console.warn('Departure state not saved:', error.message);
    },
    [soloPickerFor]
  );

  /** Post-SOLO mini-picker, question 3: who takes part in the exercise
      (an unchecked person was not in the apartment at all). */
  const pickParticipants = useCallback(
    async (participants: ('greg' | 'fiona')[]) => {
      const sessionId = soloPickerFor;
      if (!sessionId) return;
      Haptics.selectionAsync();
      // An unchecked participant has no location: reset it to null.
      const patch = {
        participants,
        ...(participants.includes('greg') ? {} : { greg_location: null }),
        ...(participants.includes('fiona') ? {} : { fiona_location: null }),
      };
      setActiveSession((prev) =>
        prev && prev.id === sessionId ? { ...prev, ...patch } : prev
      );
      const { error } = await supabase.from('sessions').update(patch).eq('id', sessionId);
      if (error) console.warn('Participants not saved:', error.message);
    },
    [soloPickerFor]
  );

  /** Post-SOLO mini-picker: where THIS participant will be during the session
      (one row per participant; Fiona can be in the hallway while
      Greg is downstairs). Also moves THEIR avatar on the map:
      hallway → landing (bottom), downstairs / outside → path (top). */
  const pickHumanLocation = useCallback(
    async (who: 'greg' | 'fiona', location: HumanLocation) => {
      const sessionId = soloPickerFor;
      if (!sessionId) return;
      Haptics.selectionAsync();
      const targetSpace: Space = location === 'couloir' ? 'couloir_ext' : 'dehors';
      setPositions((prev) => ({ ...prev, [who]: targetSpace }));
      persistPosition(who, targetSpace);
      setActiveSession((prev) =>
        prev && prev.id === sessionId ? { ...prev, [`${who}_location`]: location } : prev
      );
      const { error } = await supabase
        .from('sessions')
        .update({ [`${who}_location`]: location })
        .eq('id', sessionId);
      if (error) console.warn('Human location not saved:', error.message);
    },
    [soloPickerFor, persistPosition]
  );

  /**
   * FINISH, immediate: haptic + panel closed right away, closing
   * (edge function + recap) happens in the background. The humans keep
   * their position; nobody is moved anymore.
   */
  const stopSession = useCallback(() => {
    const session = activeSessionRef.current;
    if (!session) return;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setActiveSession(null);
    setSessionEpisodes([]);
    setLastQuickLog(null);
    setSoloPickerFor(null);
    showToast('🟢 SESSION TERMINÉE');
    (async () => {
      const { error } = await supabase.functions.invoke('close-session', {
        body: { session_id: session.id },
      });
      if (error) {
        // Closing failed: restore the panel to retry.
        setActiveSession(session);
        showToast('⚠️ CLÔTURE IMPOSSIBLE — RÉESSAYEZ');
        return;
      }
      // Recap every time: this is where the exercise / unavoidable absence
      // question is asked (the chips left the live panel).
      const { data: summary } = await supabase
        .from('session_summaries')
        .select('*')
        .eq('session_id', session.id)
        .maybeSingle();
      setRecapExercise(session.is_exercise !== false);
      setRecap((summary as SessionSummary | null) ?? null);
    })();
  }, [showToast]);

  /** Exercise / unavoidable absence, from the RECAP modal (optimistic). */
  const setRecapExerciseChoice = useCallback(
    async (isExercise: boolean) => {
      const summary = recap;
      if (!summary || recapExercise === isExercise) return;
      Haptics.selectionAsync();
      setRecapExercise(isExercise);
      const { error } = await supabase
        .from('sessions')
        .update({ is_exercise: isExercise })
        .eq('id', summary.session_id);
      if (error) console.warn('Exercise toggle not saved:', error.message);
    },
    [recap, recapExercise]
  );

  /** Target duration chosen in the SoloPicker (the level aimed for). */
  const pickTargetMinutes = useCallback(
    async (minutes: number) => {
      const sessionId = soloPickerFor;
      if (!sessionId) return;
      Haptics.selectionAsync();
      setActiveSession((prev) =>
        prev && prev.id === sessionId ? { ...prev, target_minutes: minutes } : prev
      );
      const { error } = await supabase
        .from('sessions')
        .update({ target_minutes: minutes })
        .eq('id', sessionId);
      if (error) console.warn('Target duration not saved:', error.message);
    },
    [soloPickerFor]
  );

  /**
   * An avatar was just dropped in a zone. The map now only
   * describes where everyone is (and starts/ends a walk when
   * Ubuntu goes out): alone sessions start ONLY from
   * the SOLO button or the widget.
   */
  const handleDrop = useCallback(
    (person: Person, space: Space, x: number, y: number) => {
      // Strong haptic on EVERY drop (light ones accompany the drag).
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
      // Ubuntu's mat: every ARRIVAL on the mat counts as a visit
      // (not re-drops on it, nor other avatars), wherever the
      // mat is placed on the map.
      if (person === 'ubuntu') {
        const onMat = isOnUbuntuMat(x, y, objectPosRef.current.mat);
        if (onMat && !ubuntuOnMatRef.current) logMatVisit();
        ubuntuOnMatRef.current = onMat;
      }
      const prev = positionsRef.current;
      if (prev[person] === space) return;
      const next = { ...prev, [person]: space };
      setPositions(next);
      persistPosition(person, space);

      const transition = computeTransition(prev, next);
      if (transition.walkStarted) startWalk();
      if (transition.walkEnded) endWalk();
    },
    [persistPosition, startWalk, endWalk, logMatVisit]
  );

  const handleHover = useCallback((space: Space | null) => {
    if (space) Haptics.selectionAsync();
  }, []);

  // ------------------------------------------- Movable map objects

  /** Dropping the mat or the bed: position persisted + follow-up flows
      (Overall modal after placing the mat, Dodo reopening after
      moving the bed). */
  const handleObjectDropped = useCallback(
    (object: MapObjectKind, x: number, y: number) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      setObjectPos((prev) => ({ ...prev, [object]: { x, y } }));
      if (dog) {
        supabase
          .from('object_positions')
          .upsert(
            { dog_id: dog.id, object, x, y, updated_at: new Date().toISOString() },
            { onConflict: 'dog_id,object' }
          )
          .then(({ error }) => {
            if (error) console.warn('Could not sync the object:', error.message);
          });
      }
      if (object === 'basket' && basketPlacing) {
        setBasketPlacing(false);
        setNightOpen(true);
      }
    },
    [dog, basketPlacing]
  );

  // ------------------------------------------- Moving the bed

  /** From Dodo: close the modal, make the bed blink; it will
      reopen (state kept) on drop. */
  const startBasketPlacing = useCallback(() => {
    Haptics.selectionAsync();
    setNightOpen(false);
    setBasketPlacing(true);
  }, []);

  const cancelBasketPlacing = useCallback(() => {
    setBasketPlacing(false);
    setNightOpen(true);
  }, []);

  /** DODO button: fresh opening (form reset). */
  const openNight = useCallback(() => {
    setNightOpenId((n) => n + 1);
    setNightOpen(true);
  }, []);

  const logManualWhine = useCallback(async () => {
    const session = activeSessionRef.current;
    if (!dog || !session) return;
    const nowDate = new Date();
    const { error } = await supabase.from('vocal_episodes').insert({
      dog_id: dog.id,
      session_id: session.id,
      started_at: new Date(nowDate.getTime() - 5000).toISOString(),
      ended_at: nowDate.toISOString(),
      kind: 'whine',
      source: 'manual',
    });
    if (error) {
      Alert.alert('Erreur', `Impossible d'enregistrer : ${error.message}`);
      return;
    }
    setLastQuickLog(`😢 Couinement noté à ${formatTime(nowDate.toISOString())}`);
  }, [dog]);

  const logObservation = useCallback(
    async (kind: ObservedKind) => {
      const session = activeSessionRef.current;
      if (!dog || !session) return;
      const at = new Date().toISOString();
      const { error } = await supabase
        .from('observed_events')
        .insert({ dog_id: dog.id, session_id: session.id, kind, at });
      if (error) {
        Alert.alert('Erreur', `Impossible d'enregistrer : ${error.message}`);
        return;
      }
      setLastQuickLog(`${OBSERVED_LABELS[kind]} noté à ${formatTime(at)}`);
    },
    [dog]
  );

  // ------------------------------------------------------------- Derived

  const agentStatus: AgentDisplayStatus = useMemo(() => {
    if (!lastHeartbeat) return 'unknown';
    if (secondsSince(lastHeartbeat.at, now) > HEARTBEAT_FRESH_SECONDS) return 'stale';
    return lastHeartbeat.status;
  }, [lastHeartbeat, now]);

  // Map → screen scale: the map fills the available space without distortion.
  const scale =
    mapLayout.w > 0 && mapLayout.h > 0
      ? Math.min(mapLayout.w / MAP_W, mapLayout.h / MAP_H)
      : 0;
  const mapHeight = MAP_H * scale;

  // Panels and dialogs all show at the top, in the green space
  // above the trees (under the camera badge).
  const panelTop = insets.top + 40;

  // ------------------------------------------------------------- Render

  return (
    <View style={[styles.screen, { backgroundColor: scheme === 'dark' ? '#38583A' : '#78C050' }]}>
      <View
        style={styles.mapWrapper}
        onLayout={(e) =>
          setMapLayout({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })
        }>
        {scale > 0 ? (
          <View style={{ width: MAP_W * scale, height: mapHeight, alignSelf: 'center' }}>
            <HouseMap night={scheme === 'dark'} />

            {/* Snap points during a drag: all of them for an avatar,
                indoor allowed only for the mat and the bed */}
            {draggingAvatar || draggingObject ? (
              <GridDots
                night={scheme === 'dark'}
                spots={draggingAvatar ? MAGNET_SPOTS : FURNITURE_SPOTS}
              />
            ) : null}

            {/* Movable objects (always under the characters): Ubuntu's
                mat and his blue bed */}
            <MapObject
              kind="mat"
              pos={objectPos.mat}
              otherPos={objectPos.basket}
              scale={scale}
              night={scheme === 'dark'}
              blinking={false}
              onDragChange={(dragging) => setDraggingObject(dragging ? 'mat' : null)}
              onDropped={(x, y) => handleObjectDropped('mat', x, y)}
            />
            <MapObject
              kind="basket"
              pos={objectPos.basket}
              otherPos={objectPos.mat}
              scale={scale}
              night={scheme === 'dark'}
              blinking={basketPlacing}
              onDragChange={(dragging) => setDraggingObject(dragging ? 'basket' : null)}
              onDropped={(x, y) => handleObjectDropped('basket', x, y)}
            />

            {/* Avatars */}
            {(Object.keys(AVATARS) as Person[]).map((person) => (
              <AvatarSprite
                key={person}
                person={person}
                source={AVATARS[person].source}
                space={positions[person]}
                scale={scale}
                width={AVATARS[person].w}
                height={AVATARS[person].h}
                zIndex={AVATARS[person].z}
                spots={avatarSpots}
                onDropped={handleDrop}
                onHoverSpace={handleHover}
                onDragChange={setDraggingAvatar}
              />
            ))}

            {/* Walk-in-progress badge */}
            {activeWalk ? (
              <View
                style={[
                  styles.walkBadge,
                  { backgroundColor: colors.card, borderColor: colors.border, top: 40 * scale },
                ]}>
                <Text style={[styles.walkBadgeText, { color: colors.text }]}>
                  🚶 EN BALADE · {formatChrono(secondsSince(activeWalk.at, now))}
                </Text>
              </View>
            ) : null}

          </View>
        ) : null}
      </View>

      {/* Camera status, top right of the screen */}
      <View
        pointerEvents="none"
        style={[styles.cameraBadge, { top: insets.top + 6, right: Spacing.md }]}>
        <StatusBadge status={agentStatus} />
      </View>

      {/* Retro toast, level with the camera badge, above the panels
          (the departure-state mini-picker sits right below) */}
      {toast ? (
        <Animated.View
          entering={SlideInUp.duration(220)}
          exiting={SlideOutUp.duration(160)}
          style={[
            styles.toast,
            { top: insets.top + 6, backgroundColor: colors.card, borderColor: colors.border },
          ]}>
          <Text style={[styles.toastText, { color: colors.text }]}>{toast}</Text>
        </Animated.View>
      ) : null}

      {/* The work tool: the 8 actions, in the green space
          (hidden when a panel takes the top of the screen) */}
      {!activeSession && !soloPickerFor && !basketPlacing ? (
        <View style={[styles.actionsWrap, { top: panelTop }]}>
          <ActionGrid
            onSolo={startSolo}
            onFeed={() => setFeedOpen(true)}
            onOuting={() => setOutingOpen(true)}
            onNight={openNight}
            onVelcro={() => setVelcroOpen(true)}
            onCues={() => setCuesOpen(true)}
            onOverall={() => setOverallOpen(true)}
            onCare={() => setCareOpen(true)}
            todayCues={todayCues}
            todayOveralls={todayOveralls}
            todaySoloMinutes={todaySoloMinutes}
            goals={goals}
          />
        </View>
      ) : null}

      {/* Moving the bed (from Dodo): instruction + cancel */}
      {basketPlacing ? (
        <Animated.View
          entering={SlideInUp.duration(240)}
          exiting={SlideOutUp.duration(160)}
          style={[
            styles.placingBanner,
            {
              top: panelTop,
              backgroundColor: colors.card,
              borderColor: colors.border,
              boxShadow: `4px 4px 0px 0px ${colors.border}`,
            },
          ]}>
          <Text style={[styles.placingText, { color: colors.text }]}>
            🧺 GLISSEZ LE PANIER LÀ OÙ IL A DORMI — LA MODALE REVIENDRA
          </Text>
          <Pressable onPress={cancelBasketPlacing} hitSlop={8}>
            <Text style={[styles.placingCancel, { color: colors.textSecondary }]}>ANNULER</Text>
          </Pressable>
        </Animated.View>
      ) : null}

      {/* Departure-state mini-picker (a single tap, right after SOLO),
          moved down to make room for the toast at badge level */}
      {soloPickerFor ? (
        <SoloPicker
          top={panelTop + 22}
          suggestedMinutes={suggestedTarget}
          onPickState={pickDepartureState}
          onPickLocation={pickHumanLocation}
          onPickParticipants={pickParticipants}
          onPickTarget={pickTargetMinutes}
          onDismiss={() => setSoloPickerFor(null)}
        />
      ) : null}

      {/* Running session panel (Pokémon dialog box, at the top),
          makes room for the departure-state mini-picker right after SOLO */}
      {activeSession && !soloPickerFor ? (
        <SessionPanel
          session={activeSession}
          episodes={sessionEpisodes}
          now={now}
          top={panelTop}
          lastQuickLog={lastQuickLog}
          onLogWhine={logManualWhine}
          onLogObservation={logObservation}
          onStop={stopSession}
          onOpenDetail={() =>
            router.push({ pathname: '/session/[id]', params: { id: activeSession.id } })
          }
        />
      ) : null}

      {/* The modals for everyday actions */}
      <FeedModal
        visible={feedOpen}
        topOffset={panelTop}
        dogId={dog?.id ?? null}
        onClose={() => setFeedOpen(false)}
        onSaved={showToast}
      />
      <OutingModal
        visible={outingOpen}
        topOffset={panelTop}
        dogId={dog?.id ?? null}
        onClose={() => setOutingOpen(false)}
        onSaved={showToast}
      />
      <NightModal
        visible={nightOpen}
        openId={nightOpenId}
        topOffset={panelTop}
        dogId={dog?.id ?? null}
        basketPos={objectPos.basket}
        onRepositionBasket={startBasketPlacing}
        onClose={() => setNightOpen(false)}
        onSaved={showToast}
      />
      <CuesModal
        visible={cuesOpen}
        topOffset={panelTop}
        dogId={dog?.id ?? null}
        todayCount={todayCues}
        goal={goals.cues}
        onClose={() => setCuesOpen(false)}
        onSaved={(message) => {
          setTodayCues((n) => n + 1);
          showToast(message);
        }}
      />
      <OverallModal
        visible={overallOpen}
        topOffset={panelTop}
        dogId={dog?.id ?? null}
        todayCount={todayOveralls}
        goal={goals.overalls}
        onClose={() => setOverallOpen(false)}
        onSaved={(message) => {
          setTodayOveralls((n) => n + 1);
          showToast(message);
        }}
      />
      <CareModal
        visible={careOpen}
        topOffset={panelTop}
        dogId={dog?.id ?? null}
        onClose={() => setCareOpen(false)}
        onSaved={showToast}
      />
      <VelcroModal
        visible={velcroOpen}
        topOffset={panelTop}
        dogId={dog?.id ?? null}
        onClose={() => setVelcroOpen(false)}
        onSaved={showToast}
      />
      {/* End-of-session recap */}
      <Modal visible={!!recap} transparent animationType="fade" onRequestClose={() => setRecap(null)}>
        <View style={[styles.modalBackdrop, { paddingTop: panelTop }]}>
          {recap ? (
            // No Reanimated entering inside a native Modal (it can stay
            // stuck invisible); the Modal's fade is enough.
            <View
              style={[
                styles.dialog,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                  boxShadow: `5px 5px 0px 0px ${colors.border}`,
                },
              ]}>
              <Text style={[styles.dialogTitle, { color: colors.text }]}>RÉCAP SESSION</Text>
              <RecapRow
                label="DURÉE"
                value={
                  recap.ended_at
                    ? formatDuration(
                        (new Date(recap.ended_at).getTime() - new Date(recap.started_at).getTime()) /
                          1000
                      )
                    : '—'
                }
              />
              <RecapRow label="TEMPS VOCALISÉ" value={formatDuration(recap.total_vocal_seconds)} />
              <RecapRow label="ÉPISODES" value={String(recap.episode_count)} />
              <RecapRow label="CALME" value={`${Math.round(recap.calm_percent)} %`} />
              {/* Training exercise or unavoidable absence (errands…)? The
                  question is asked once the session is over; unavoidable
                  absences can be filtered out of the stats. */}
              <View style={styles.exerciseRow}>
                <Pressable
                  onPress={() => setRecapExerciseChoice(true)}
                  style={[
                    styles.exerciseChip,
                    {
                      backgroundColor: recapExercise ? colors.accent : colors.background,
                      borderColor: colors.border,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.exerciseChipText,
                      { color: recapExercise ? colors.accentText : colors.text },
                    ]}>
                    🎯 EXERCICE
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setRecapExerciseChoice(false)}
                  style={[
                    styles.exerciseChip,
                    {
                      backgroundColor: !recapExercise ? colors.accent : colors.background,
                      borderColor: colors.border,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.exerciseChipText,
                      { color: !recapExercise ? colors.accentText : colors.text },
                    ]}>
                    🛒 SUBIE
                  </Text>
                </Pressable>
              </View>
              <View style={styles.dialogButtons}>
                <Pressable
                  onPress={() => {
                    const id = recap.session_id;
                    setRecap(null);
                    router.push({ pathname: '/session/[id]', params: { id } });
                  }}
                  style={[styles.dialogButton, { backgroundColor: colors.background, borderColor: colors.border }]}>
                  <Text style={[styles.dialogButtonText, { color: colors.text }]}>DÉTAIL</Text>
                </Pressable>
                <Pressable
                  onPress={() => setRecap(null)}
                  style={[styles.dialogButton, { backgroundColor: colors.accent, borderColor: colors.border }]}>
                  <Text style={[styles.dialogButtonText, { color: colors.accentText }]}>OK !</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

function RecapRow({ label, value }: { label: string; value: string }) {
  const colors = useTheme();
  return (
    <View style={styles.recapRow}>
      <Text style={[styles.recapLabel, { color: colors.textSecondary }]}>{label}</Text>
      <Text style={[styles.recapValue, { color: colors.text }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  // Map anchored at the bottom: the outer hallway touches the tab bar, any
  // extra goes into the grass at the top (matching green background).
  mapWrapper: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  cameraBadge: {
    position: 'absolute',
  },
  walkBadge: {
    position: 'absolute',
    alignSelf: 'center',
    borderWidth: 2,
    borderRadius: 2,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  walkBadgeText: {
    fontSize: 8,
  },
  toast: {
    position: 'absolute',
    alignSelf: 'center',
    borderWidth: 3,
    borderRadius: 2,
    paddingHorizontal: 12,
    paddingVertical: 10,
    maxWidth: '86%',
    zIndex: 200,
  },
  toastText: {
    fontSize: 9,
    lineHeight: 15,
    textAlign: 'center',
  },
  // The work tool (SOLO + 6 buttons), in the green space.
  actionsWrap: {
    position: 'absolute',
    left: Spacing.md,
    right: Spacing.md,
    zIndex: 110,
  },
  placingBanner: {
    position: 'absolute',
    left: Spacing.md,
    right: Spacing.md,
    borderWidth: 3,
    borderRadius: 2,
    padding: Spacing.md,
    gap: Spacing.sm,
    alignItems: 'center',
    zIndex: 120,
  },
  placingText: {
    fontSize: 8,
    lineHeight: 13,
    textAlign: 'center',
  },
  placingCancel: {
    fontSize: 8,
    marginTop: 2,
  },
  exerciseRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  exerciseChip: {
    flex: 1,
    borderWidth: 2,
    borderRadius: 2,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  exerciseChipText: {
    fontSize: 7,
  },
  // Dialogs aligned at the top (in the green space above the trees).
  modalBackdrop: {
    flex: 1,
    backgroundColor: '#00000066',
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingHorizontal: Spacing.lg,
  },
  dialog: {
    width: '100%',
    maxWidth: 360,
    borderWidth: 3,
    borderRadius: 2,
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  dialogTitle: {
    fontSize: 12,
    marginBottom: 2,
  },
  dialogButtons: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginTop: 2,
  },
  dialogButton: {
    flex: 1,
    borderWidth: 2,
    borderRadius: 2,
    paddingVertical: 12,
    alignItems: 'center',
  },
  dialogButtonText: {
    fontSize: 9,
  },
  recapRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  recapLabel: {
    fontSize: 8,
  },
  recapValue: {
    fontSize: 9,
  },
});
