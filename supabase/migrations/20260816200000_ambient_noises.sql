-- "Other noises": every sound heard during an alone session,
-- including the ones YAMNet did NOT keep as vocalizations.
--
-- Why: very quiet whines fall below the detection threshold.
-- For a few weeks, the agent records every noise (video clip
-- in the `clips` bucket, subfolder {dog_id}/noises/); in the app, the
-- "Other noises" section of the session detail lets you say "that
-- was a whine"; the row is then promoted to a vocalization and its
-- clip escapes the purge. The set of promoted rows will be used to recalibrate
-- the detector.
--
-- Retention: the agent purges clips and non-promoted rows older than
-- 30 days (see agent/noises.py).

create table public.ambient_noises (
  id uuid primary key default gen_random_uuid(),
  dog_id uuid not null references public.dogs (id) on delete cascade,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  -- Max volume of the noise (RMS 0..1), same scale as vocal_episodes.
  peak_rms real,
  -- Top YAMNet class of the loudest window (informational).
  top_label text,
  -- "Dog evidence" score at the time of the noise: the variable to recalibrate.
  dog_score real,
  clip_path text,
  -- Marked "that was a whine" from the app: exempt from the purge, and a record
  -- of a whine NOT detected by the agent.
  promoted boolean not null default false,
  promoted_episode_id uuid references public.vocal_episodes (id) on delete set null,
  created_at timestamptz not null default now()
);

-- Noises are read by time range (those of a given session).
create index ambient_noises_dog_started_at_idx
  on public.ambient_noises (dog_id, started_at);

alter table public.ambient_noises enable row level security;

create policy ambient_noises_member_all on public.ambient_noises
  for all using (public.is_dog_member(dog_id)) with check (public.is_dog_member(dog_id));
