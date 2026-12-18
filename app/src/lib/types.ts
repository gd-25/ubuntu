/** Row types matching the Supabase schema exactly. All timestamps are UTC ISO strings. */

export type SessionTrigger = 'manual' | 'geofence';
export type EpisodeKind = 'bark' | 'howl' | 'whine';
export type AgentStatus = 'listening' | 'camera_unreachable' | 'offline';

export interface Dog {
  id: string;
  owner_id: string;
  name: string;
  created_at: string;
}

/** 'away' = humans left the house; 'in_home' = isolated in a room. */
export type SolitudeType = 'away' | 'in_home';

/** Ubuntu's state at departure (captured right after the SOLO tap). */
export type DepartureState = 'asleep' | 'settled' | 'active' | 'following';

/** Who left, inferred from the avatar positions at the time of the tap. */
export type DepartureType = 'solo_greg' | 'solo_fiona' | 'duo';

/** Where the human will be during the session (chosen right after departure). */
export type HumanLocation = 'couloir' | 'en_bas' | 'dehors';

/** 'solo' = Ubuntu left alone (the exercise); 'night' = the family sleeps,
    the agent logs noises but records no video. */
export type SessionKind = 'solo' | 'night';

export interface Session {
  id: string;
  kind: SessionKind;
  dog_id: string;
  started_at: string;
  ended_at: string | null;
  trigger: SessionTrigger;
  notes: string | null;
  solitude_type: SolitudeType | null;
  departure_state: DepartureState | null;
  departure_type: DepartureType | null;
  /** false = unavoidable absence (errands…), excluded from training stats. */
  is_exercise: boolean;
  /** Computed at close: last episode < 30 s before the end of the session. */
  returned_during_vocalization: boolean | null;
  /** Where the human is during the session; LEGACY (a single value). */
  human_location: HumanLocation | null;
  /** Location per participant (Fiona hallway, Greg downstairs…). */
  greg_location: HumanLocation | null;
  fiona_location: HumanLocation | null;
  /** Who takes part in the exercise (an absent person was not in the apartment). */
  participants: ('greg' | 'fiona')[];
  /** Target duration at start (minutes): the training level. */
  target_minutes: number | null;
}

export interface VocalEpisode {
  id: string;
  session_id: string | null;
  dog_id: string;
  started_at: string;
  ended_at: string;
  kind: EpisodeKind;
  avg_confidence: number | null;
  peak_confidence: number | null;
  /** Max volume (RMS 0..1) produced during the episode; the variable that
      matters: more telling than the bark/howl/whine family. */
  peak_rms: number | null;
  clip_path: string | null;
  /** 'agent' = detected by YAMNet; 'manual' = entered by the user. */
  source: 'agent' | 'manual';
  /** Dismissed false positive: kept in the database (with its clip, to refine
      YAMNet later) but excluded from the stats and timeline. */
  dismissed: boolean;
}

/**
 * A noise heard during a session but NOT kept as a vocalization by
 * the agent (YAMNet threshold too strict for quiet whines). Kept
 * 30 days with its clip; "promoted" from the session detail, it
 * becomes a real vocalization and its clip is kept; the list of
 * promoted ones will be used to recalibrate the detector.
 */
export interface AmbientNoise {
  id: string;
  dog_id: string;
  started_at: string;
  ended_at: string;
  peak_rms: number | null;
  /** Top YAMNet class at the time of the noise (informational). */
  top_label: string | null;
  dog_score: number | null;
  clip_path: string | null;
  promoted: boolean;
  promoted_episode_id: string | null;
  created_at: string;
}

/**
 * Behavioral observation during a session (not a vocalization).
 * 'sit' and 'down' are the two relief markers;
 * 'relief' is the old generic marker, kept for history.
 */
export type ObservedKind = 'relief' | 'panic' | 'sit' | 'down';

export interface ObservedEvent {
  id: string;
  dog_id: string;
  session_id: string | null;
  kind: ObservedKind;
  at: string;
  created_at: string;
}

export interface AgentHeartbeat {
  id: number;
  dog_id: string;
  at: string;
  status: AgentStatus;
  rms_level: number;
}

/** Session particular ("Tapis de léchage", …), editable list per dog. */
export interface Tag {
  id: string;
  dog_id: string;
  label: string;
  created_at: string;
}

export interface SessionTag {
  session_id: string;
  tag_id: string;
  created_at: string;
}

/**
 * 'mat' = Ubuntu went to his mat (a behavior we encourage).
 * 'fake_cue' = fake departure cues (goal 10/day). 'care' = dog-sitting.
 * 'velcro' = clingy (follows us everywhere, start/end + notes).
 * 'training' = commands practiced (commands + success_rating), 'incident' =
 * notable event, 'health' = health/care, 'note' = catch-all; four
 * kinds entered mostly through the AI assistant.
 */
export type ActivityKind =
  | 'walk'
  | 'meal'
  | 'play'
  | 'mat'
  | 'fake_cue'
  | 'care'
  | 'velcro'
  | 'training'
  | 'incident'
  | 'health'
  | 'note'
  | 'other';

/** Objects used during a fake departure cue. */
export type FakeCue = 'keys' | 'shoes' | 'socks' | 'elevator' | 'stairs' | 'gate';

/** Meal type: kibble / wet food / other. */
export type MealKind = 'kibble' | 'pate' | 'other';

export interface Activity {
  id: string;
  dog_id: string;
  kind: ActivityKind;
  at: string;
  /** End of walk (null while the walk is in progress). */
  ended_at: string | null;
  /** Meal: fraction of the ration (0.25 / 0.5 / 0.75 / 1) and type. */
  meal_fraction: number | null;
  meal_kind: MealKind | null;
  notes: string | null;
  /** Outing: poops and off-leash (long walk). */
  poop_small: boolean | null;
  poop_big: boolean | null;
  off_leash: boolean | null;
  /** Fake cues: objects used. */
  cues: FakeCue[] | null;
  /** Dog-sitting: the person's name + duration. */
  caregiver: string | null;
  duration_minutes: number | null;
  /** Training: commands practiced (lowercase) + success 1-5. */
  commands: string[] | null;
  success_rating: number | null;
  /** Health: weight if weighed. */
  weight_kg: number | null;
  /** 'assistant' = inserted after validating a chat proposal. */
  created_via: 'app' | 'assistant';
  created_at: string;
}

/**
 * Where Ubuntu slept that night, relative to the bedroom (his exact
 * position comes from the bed). `on_bed` is an old choice kept
 * for nights already recorded.
 */
export type NightLocation = 'outside_room' | 'in_room' | 'half_half' | 'on_bed';

/**
 * A night of sleep. Night vocalizations stay orphan episodes
 * (session_id null, no video): they are linked by time range.
 */
export interface Night {
  id: string;
  dog_id: string;
  started_at: string;
  ended_at: string;
  location: NightLocation;
  notes: string | null;
  /** Where the bed was that night (map units + zone). */
  basket_x: number | null;
  basket_y: number | null;
  basket_space: Space | null;
  created_at: string;
}

/** Movable map object (mat, bed): exact shared position. */
export interface ObjectPosition {
  dog_id: string;
  object: 'mat' | 'basket';
  x: number;
  y: number;
  updated_at: string;
}

/**
 * Training exercise (formerly the Overall protocol). The mat position is
 * no longer entered; the columns stay for old sessions.
 */
export interface OverallSession {
  id: string;
  dog_id: string;
  at: string;
  duration_minutes: number;
  treats_count: number;
  notes: string | null;
  mat_x: number | null;
  mat_y: number | null;
  mat_space: Space | null;
  created_at: string;
}

/** Free note attached to a Journal day (e.g. where Ubuntu was). */
export interface DayNote {
  id: string;
  dog_id: string;
  /** Day in YYYY-MM-DD format. */
  day: string;
  content: string;
  updated_at: string;
  created_at: string;
}

/** App improvement idea, entered in Settings (plain storage). */
export interface AppImprovement {
  id: string;
  dog_id: string;
  content: string;
  created_at: string;
}

/** Family members on the house map. */
export type Person = 'greg' | 'fiona' | 'ubuntu';

/** Human family member (the one who leaves Ubuntu alone). */
export type Participant = Exclude<Person, 'ubuntu'>;

/** Map spaces: rooms, balcony, landing and outside (forest). */
export type Space =
  | 'bureau'
  | 'chambre'
  | 'salon'
  | 'balcon'
  | 'dehors'
  | 'sdb'
  | 'couloir_int'
  | 'couloir_ext'
  | 'wc';

export interface AvatarPosition {
  dog_id: string;
  person: Person;
  space: Space;
  updated_at: string;
}

export interface PushToken {
  id: string;
  user_id: string;
  expo_token: string;
  platform: string;
  created_at: string;
}

/** Conversation with the AI assistant (shared between the dog's members). */
export interface AssistantConversation {
  id: string;
  dog_id: string;
  /** Generated automatically after the first exchange. */
  title: string | null;
  created_by: Participant | null;
  created_at: string;
  updated_at: string;
}

/**
 * Structured entry proposed by the assistant (propose_entries tool),
 * normalized in the Edge Function: dates in ISO UTC, kind validated. The app
 * inserts it into `activities` after the VALIDER tap. `op` is missing on
 * messages from before edits existed (default: insert).
 */
export interface ProposalEntry {
  op?: 'insert';
  kind: ActivityKind;
  at: string;
  ended_at: string | null;
  duration_minutes: number | null;
  notes: string | null;
  commands: string[] | null;
  success_rating: number | null;
  weight_kg: number | null;
  meal_fraction: number | null;
  meal_kind: MealKind | null;
  caregiver: string | null;
  cues: string[] | null;
  off_leash: boolean | null;
  poop_small: boolean | null;
  poop_big: boolean | null;
}

/** Edit or deletion of an existing event (propose_changes tool). */
export interface ProposalChange {
  op: 'update' | 'delete';
  table:
    | 'sessions'
    | 'activities'
    | 'nights'
    | 'overall_sessions'
    | 'observed_events';
  id: string;
  /** update: fields already normalized (times in ISO UTC); delete: null. */
  fields: Record<string, unknown> | null;
  label: string;
}

/** Early session close: end moved earlier + later vocalizations dismissed. */
export interface ProposalTrim {
  op: 'trim_session';
  session_id: string;
  end_at: string;
  label: string;
}

export type ProposalOp = ProposalEntry | ProposalChange | ProposalTrim;

export interface AssistantMessage {
  id: string;
  conversation_id: string;
  dog_id: string;
  role: 'user' | 'assistant';
  content: string;
  /** Who wrote the user message (null for the assistant). */
  author: Participant | null;
  proposals: ProposalOp[] | null;
  proposal_status: 'pending' | 'confirmed' | 'dismissed' | null;
  created_at: string;
}

/** RAG library document (`library` bucket, indexed in chunks). */
export interface LibraryDocument {
  id: string;
  dog_id: string;
  title: string;
  storage_path: string;
  source_url: string | null;
  status: 'pending' | 'processing' | 'ready' | 'error';
  error: string | null;
  chunk_count: number;
  created_at: string;
}

/** Dog profile maintained by the assistant (and editable by hand). */
export interface AssistantProfile {
  dog_id: string;
  content: string;
  updated_by: Participant | null;
  updated_at: string;
}

/** Row shape of the `session_summaries` view. */
export interface SessionSummary {
  session_id: string;
  dog_id: string;
  started_at: string;
  ended_at: string | null;
  solitude_type: SolitudeType | null;
  is_exercise: boolean;
  departure_state: DepartureState | null;
  departure_type: DepartureType | null;
  returned_during_vocalization: boolean | null;
  episode_count: number;
  total_vocal_seconds: number;
  bark_seconds: number;
  howl_seconds: number;
  whine_seconds: number;
  longest_episode_seconds: number;
  time_to_first_vocalization_seconds: number | null;
  calm_percent: number;
  kind: SessionKind;
}
