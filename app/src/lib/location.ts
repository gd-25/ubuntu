/**
 * Location of the humans (Greg and Fiona): a zone around
 * the apartment, monitored by the system (iOS geofencing).
 *
 * Two uses:
 *  1. move the person's avatar on the map: in the apartment
 *     (living room) when they are home, on the path (outside) otherwise;
 *  2. suggest a SOLO session: if I am at the apartment, today's
 *     alone goal is not reached and it is between
 *     10:30 and 22:30, a local notification suggests leaving
 *     Boubou alone (only one per day).
 *
 * The rule "Fiona is there and not Greg → Fiona is notified; both there →
 * both notified" comes down to "whoever is at the apartment gets the
 * notification": everything is decided on the device, without a server.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';

import { parisDayKey } from '@/lib/format';
import { DEFAULT_GOALS, fetchGoals } from '@/lib/goals';
import { supabase } from '@/lib/supabase';
import type { Participant } from '@/lib/types';

/** Apartment address (geocoded on first setup). */
export const HOME_ADDRESS = '4T passage de Melun, 75019 Paris';

/** Fallback if geocoding fails (center of passage de Melun). */
const HOME_FALLBACK = { latitude: 48.8838936, longitude: 2.3764163 };

/** Radius of the "at home" zone. Wide enough to cover the building
 *  and city GPS accuracy, tight enough not to spill over. */
const HOME_RADIUS_METERS = 140;

const GEOFENCE_TASK = 'ubuntu-home-geofence';
const STORAGE_KEY = 'ubuntu.location.v1';

/** Window during which suggesting a session is OK (Paris time). */
const NUDGE_START_MINUTES = 10 * 60 + 30;
const NUDGE_END_MINUTES = 22 * 60 + 30;

/** What tracking needs to know, including when woken in the background
 *  (no React context is available there). */
interface LocationState {
  enabled: boolean;
  dogId: string | null;
  person: Participant | null;
  home: { latitude: number; longitude: number } | null;
  /** Last known position relative to the apartment. */
  atHome: boolean | null;
  /** Day (YYYY-MM-DD) of the last scheduled notification. */
  lastNudgeDay: string | null;
  /** Id of the pending notification (to cancel it). */
  pendingNudgeId: string | null;
}

const EMPTY_STATE: LocationState = {
  enabled: false,
  dogId: null,
  person: null,
  home: null,
  atHome: null,
  lastNudgeDay: null,
  pendingNudgeId: null,
};

export async function readState(): Promise<LocationState> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_STATE;
    return { ...EMPTY_STATE, ...(JSON.parse(raw) as Partial<LocationState>) };
  } catch {
    return EMPTY_STATE;
  }
}

async function writeState(patch: Partial<LocationState>): Promise<LocationState> {
  const next = { ...(await readState()), ...patch };
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}

/** Minutes elapsed since midnight, Paris time. */
function parisMinutesOfDay(date: Date): number {
  const parts = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return get('hour') * 60 + get('minute');
}

/** Alone minutes already accumulated today (solo sessions only, nights excluded). */
async function todaySoloMinutes(dogId: string): Promise<number> {
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const { data, error } = await supabase
    .from('sessions')
    .select('started_at, ended_at')
    .eq('dog_id', dogId)
    .eq('kind', 'solo')
    .gte('started_at', todayStart.toISOString());
  if (error) throw new Error(error.message);
  const now = Date.now();
  const seconds = ((data as { started_at: string; ended_at: string | null }[] | null) ?? []).reduce(
    (sum, s) => {
      const end = s.ended_at ? new Date(s.ended_at).getTime() : now;
      return sum + Math.max(0, end - new Date(s.started_at).getTime()) / 1000;
    },
    0
  );
  return Math.round(seconds / 60);
}

/** Cancels the pending suggestion (goal reached, or we left). */
async function cancelNudge(state: LocationState) {
  if (!state.pendingNudgeId) return;
  try {
    await Notifications.cancelScheduledNotificationAsync(state.pendingNudgeId);
  } catch {
    // Already delivered or unknown: nothing to do.
  }
  await writeState({ pendingNudgeId: null });
}

/**
 * (Re)decides whether to suggest a SOLO session today. Called on
 * every zone entry/exit and every home refresh.
 */
export async function refreshSoloNudge(context?: {
  soloMinutes: number;
  goalMinutes: number;
}): Promise<void> {
  const state = await readState();
  if (!state.enabled || !state.dogId) return;

  // Not at home: nothing to suggest (and cancel anything pending).
  if (state.atHome !== true) {
    await cancelNudge(state);
    return;
  }

  let soloMinutes = context?.soloMinutes;
  let goalMinutes = context?.goalMinutes;
  if (soloMinutes === undefined || goalMinutes === undefined) {
    try {
      const [minutes, goals] = await Promise.all([
        todaySoloMinutes(state.dogId),
        fetchGoals(state.dogId),
      ]);
      soloMinutes = minutes;
      goalMinutes = goals.soloMinutes;
    } catch {
      // Network unavailable (background wake-up): will retry.
      return;
    }
  }
  goalMinutes = goalMinutes || DEFAULT_GOALS.soloMinutes;

  // Goal reached: do not bother anyone.
  if (soloMinutes >= goalMinutes) {
    await cancelNudge(state);
    return;
  }

  const today = parisDayKey(new Date().toISOString());
  if (state.lastNudgeDay === today) return;
  if (state.pendingNudgeId) return;

  const minutes = parisMinutesOfDay(new Date());
  if (minutes > NUDGE_END_MINUTES) return;

  // Before the window opens: schedule for 10:30; inside it:
  // in ten minutes (time to get in and put things down; and
  // if a session starts meanwhile, the suggestion is cancelled).
  const date = new Date();
  if (minutes < NUDGE_START_MINUTES) date.setTime(date.getTime() + (NUDGE_START_MINUTES - minutes) * 60_000);
  else date.setTime(date.getTime() + 10 * 60_000);

  const remaining = Math.max(1, goalMinutes - soloMinutes);
  const id = await Notifications.scheduleNotificationAsync({
    content: {
      title: '🚪 Et si tu laissais Boubou seul ?',
      body: `Il reste ${remaining} min de solitude à faire aujourd'hui (objectif ${goalMinutes} min).`,
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date },
  });
  await writeState({ pendingNudgeId: id, lastNudgeDay: today });
}

/** Moves the person's avatar: living room if they are home, path otherwise. */
async function syncAvatar(state: LocationState, atHome: boolean) {
  if (!state.dogId || !state.person) return;
  const { error } = await supabase.from('avatar_positions').upsert(
    {
      dog_id: state.dogId,
      person: state.person,
      space: atHome ? 'salon' : 'dehors',
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'dog_id,person' }
  );
  if (error) console.warn('Location not saved:', error.message);
}

/** Zone entry or exit: avatar + session suggestion. */
async function handlePresence(atHome: boolean) {
  const state = await writeState({ atHome });
  if (!state.enabled) return;
  await syncAvatar(state, atHome);
  await refreshSoloNudge();
}

// The task must be defined when the module loads, outside any
// component: the system relaunches the app in the background to run it.
TaskManager.defineTask(GEOFENCE_TASK, async ({ data, error }) => {
  if (error) return;
  const { eventType } = (data ?? {}) as { eventType?: Location.GeofencingEventType };
  if (eventType === undefined) return;
  await handlePresence(eventType === Location.GeofencingEventType.Enter);
});

/** Apartment coordinates (geocoding, with a hard-coded fallback). */
async function resolveHome(): Promise<{ latitude: number; longitude: number }> {
  try {
    const results = await Location.geocodeAsync(HOME_ADDRESS);
    const first = results[0];
    if (first) return { latitude: first.latitude, longitude: first.longitude };
  } catch {
    // Geocoder unavailable: the fallback will do.
  }
  return HOME_FALLBACK;
}

/**
 * Turns tracking on: permissions, apartment geocoding, starting the
 * zone monitoring and the first measurement. Returns an error message
 * in French, or null if everything went well.
 */
export async function enableHomeTracking(
  dogId: string,
  person: Participant
): Promise<string | null> {
  const foreground = await Location.requestForegroundPermissionsAsync();
  if (foreground.status !== 'granted') return 'Permission de localisation refusée.';

  const background = await Location.requestBackgroundPermissionsAsync();
  if (background.status !== 'granted') {
    return 'Il faut autoriser la localisation « Toujours » pour être prévenu même app fermée.';
  }

  const notifications = await Notifications.getPermissionsAsync();
  if (!notifications.granted) await Notifications.requestPermissionsAsync();

  const home = await resolveHome();
  await writeState({ enabled: true, dogId, person, home });

  try {
    if (await Location.hasStartedGeofencingAsync(GEOFENCE_TASK)) {
      await Location.stopGeofencingAsync(GEOFENCE_TASK);
    }
    await Location.startGeofencingAsync(GEOFENCE_TASK, [
      {
        identifier: 'home',
        latitude: home.latitude,
        longitude: home.longitude,
        radius: HOME_RADIUS_METERS,
        notifyOnEnter: true,
        notifyOnExit: true,
      },
    ]);
  } catch (error) {
    await writeState({ enabled: false });
    return error instanceof Error ? error.message : 'Surveillance de zone impossible.';
  }

  await checkPositionNow();
  return null;
}

/** Turns tracking off (and the pending suggestion). */
export async function disableHomeTracking(): Promise<void> {
  const state = await readState();
  await cancelNudge(state);
  try {
    if (await Location.hasStartedGeofencingAsync(GEOFENCE_TASK)) {
      await Location.stopGeofencingAsync(GEOFENCE_TASK);
    }
  } catch {
    // Already stopped.
  }
  await writeState({ enabled: false, atHome: null });
}

/** Approximate distance in meters between two points (equirectangular). */
function distanceMeters(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number }
): number {
  const toRad = Math.PI / 180;
  const x = (b.longitude - a.longitude) * toRad * Math.cos(((a.latitude + b.latitude) / 2) * toRad);
  const y = (b.latitude - a.latitude) * toRad;
  return Math.sqrt(x * x + y * y) * 6_371_000;
}

/**
 * Immediate measurement: geofencing only reports CROSSINGS, so we
 * need to resync when the app launches (and when it returns to the
 * foreground).
 */
export async function checkPositionNow(): Promise<boolean | null> {
  const state = await readState();
  if (!state.enabled || !state.home) return null;
  try {
    const position = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    const atHome =
      distanceMeters(state.home, {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      }) <= HOME_RADIUS_METERS;
    if (atHome !== state.atHome) await handlePresence(atHome);
    return atHome;
  } catch {
    return state.atHome;
  }
}

/** Keeps the config up to date once the dog/person are known. */
export async function syncTrackingContext(dogId: string, person: Participant): Promise<void> {
  const state = await readState();
  if (!state.enabled) return;
  if (state.dogId === dogId && state.person === person) return;
  await writeState({ dogId, person });
}
