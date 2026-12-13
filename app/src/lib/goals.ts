import { supabase } from '@/lib/supabase';

/** Daily goals, configurable in Settings (dog_goals table). */
export interface Goals {
  /** Fake cues per day. */
  cues: number;
  /** Overall sessions per day. */
  overalls: number;
  /** Alone minutes (SOLO sessions) per day. */
  soloMinutes: number;
}

/** Default values as long as no dog_goals row exists. */
export const DEFAULT_GOALS: Goals = {
  cues: 10,
  overalls: 1,
  soloMinutes: 15,
};

interface DogGoalsRow {
  cues_per_day: number;
  overalls_per_day: number;
  solo_minutes_per_day: number;
}

/** The dog's goals (default values if no row or a network error). */
export async function fetchGoals(dogId: string): Promise<Goals> {
  const { data, error } = await supabase
    .from('dog_goals')
    .select('*')
    .eq('dog_id', dogId)
    .maybeSingle();
  if (error || !data) return DEFAULT_GOALS;
  const row = data as DogGoalsRow;
  return {
    cues: row.cues_per_day,
    overalls: row.overalls_per_day,
    soloMinutes: row.solo_minutes_per_day,
  };
}

/**
 * Suggested level for the NEXT session (minutes), based on the
 * last finished exercise sessions:
 * - the last one was restless (< 80 % calm) → go down by half;
 * - 3 calm sessions in a row (≥ 95 %) → +25 %;
 * - otherwise repeat the last one's duration.
 * Duration follows calm, never leads it.
 */
export async function suggestTargetMinutes(dogId: string): Promise<number> {
  const { data, error } = await supabase
    .from('session_summaries')
    .select('started_at, ended_at, calm_percent')
    .eq('dog_id', dogId)
    .eq('is_exercise', true)
    .not('ended_at', 'is', null)
    .order('started_at', { ascending: false })
    .limit(3);
  const rows = (data as { started_at: string; ended_at: string; calm_percent: number }[] | null) ?? [];
  if (error || rows.length === 0) return DEFAULT_GOALS.soloMinutes;
  const minutesOf = (r: { started_at: string; ended_at: string }) =>
    Math.max(1, Math.round((Date.parse(r.ended_at) - Date.parse(r.started_at)) / 60_000));
  const base = Math.max(5, minutesOf(rows[0]));
  if (rows[0].calm_percent < 80) return Math.max(5, Math.round(base / 2));
  if (rows.length === 3 && rows.every((r) => r.calm_percent >= 95)) {
    return Math.round(base * 1.25);
  }
  return base;
}

/** Saves the goals (upsert of the dog's row). */
export async function saveGoals(dogId: string, goals: Goals): Promise<string | null> {
  const { error } = await supabase.from('dog_goals').upsert(
    {
      dog_id: dogId,
      cues_per_day: goals.cues,
      overalls_per_day: goals.overalls,
      solo_minutes_per_day: goals.soloMinutes,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'dog_id' }
  );
  return error ? error.message : null;
}
