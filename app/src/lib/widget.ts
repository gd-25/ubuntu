import { Platform } from 'react-native';

/**
 * iOS widget sync (lock screen): the session state is
 * written into the shared app group, the widget reads it in its timeline.
 * The native module only exists in builds (not in Expo Go), so everything
 * is best-effort behind try/catch.
 */
const APP_GROUP = 'group.com.gregdeshusses.ubuntu';

interface WidgetState {
  /** Start of the running SOLO session (null if none). */
  sessionStartedAt: string | null;
  /** Alone minutes accumulated today and today's goal. */
  soloMinutes: number;
  soloGoal: number;
}

let storage: { set: (key: string, value: number | string) => void } | null = null;
let reload: (() => void) | null = null;
if (Platform.OS === 'ios') {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { ExtensionStorage } = require('@bacons/apple-targets');
    storage = new ExtensionStorage(APP_GROUP);
    reload = () => ExtensionStorage.reloadWidget();
  } catch {
    // Expo Go: no native module, the widget does not exist anyway.
  }
}

/**
 * Config for the widget's App Intents (BALADE/SOLO buttons and status): the
 * widget calls the widget-actions edge function directly; it needs
 * the dog_id, the URL and the secret. Push it as soon as the dog is known.
 */
export function syncWidgetConfig(dogId: string): void {
  if (!storage) return;
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const secret = process.env.EXPO_PUBLIC_WIDGET_SECRET;
  if (!url || !secret) return;
  try {
    storage.set('widget.dogId', dogId);
    storage.set('widget.functionUrl', `${url}/functions/v1/widget-actions`);
    storage.set('widget.secret', secret);
    reload?.();
  } catch (error) {
    console.warn('Could not configure the widget:', error);
  }
}

/** Pushes the current state to the widget and reloads it. */
export function syncWidget(state: WidgetState): void {
  if (!storage) return;
  try {
    storage.set(
      'sessionStartedAt',
      state.sessionStartedAt ? new Date(state.sessionStartedAt).getTime() / 1000 : 0
    );
    storage.set('soloMinutes', Math.round(state.soloMinutes));
    storage.set('soloGoal', Math.round(state.soloGoal));
    reload?.();
  } catch (error) {
    console.warn('Could not sync the widget:', error);
  }
}
