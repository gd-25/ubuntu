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
