-- Home screen as a work tool: richer sessions (state at departure, departure
-- type, exercise vs unavoidable absence, return during vocalization), detailed
-- outings, fake cues, dog-sitting, nights (sleep) and Overall protocol sessions.

-- ------------------------------------------------------------- sessions

-- Ubuntu's state at departure (captured right after the SOLO tap):
-- the most predictive variable, a single tap.
alter table public.sessions
  add column departure_state text
    check (departure_state in ('asleep', 'settled', 'active', 'following'));

-- Who left, inferred from the avatar positions at the time of the tap.
alter table public.sessions
  add column departure_type text
    check (departure_type in ('solo_greg', 'solo_fiona', 'duo'));

-- false = unavoidable absence (errands…): excluded from training stats.
alter table public.sessions
  add column is_exercise boolean not null default true;

-- Computed at close: last vocal episode ended less than 30 s before the
-- end of the session → we came back during/right after a vocalization.
alter table public.sessions
  add column returned_during_vocalization boolean;

-- ----------------------------------------------------------- activities

-- 'fake_cue' = fake departure cues (keys, shoes…), goal 15/day.
-- 'care' = dog-sitting by someone else.
alter table public.activities drop constraint activities_kind_check;
alter table public.activities add constraint activities_kind_check
  check (kind in ('walk', 'meal', 'play', 'mat', 'fake_cue', 'care', 'other'));

-- Outing: poops and off-leash (long walk).
alter table public.activities add column poop_small boolean;
alter table public.activities add column poop_big boolean;
alter table public.activities add column off_leash boolean;

-- Fake cues: objects used ('keys', 'shoes', 'socks', 'elevator').
alter table public.activities add column cues text[];

-- Dog-sitting: the person's name + duration.
alter table public.activities add column caregiver text;
alter table public.activities
  add column duration_minutes integer check (duration_minutes > 0);

-- ---------------------------------------------------------------- nights

-- One night of sleep: place + time range. Night vocalizations stay
-- orphan episodes (session_id null, no video): they are linked by
-- time range at display time.
create table public.nights (
  id uuid primary key default gen_random_uuid(),
  dog_id uuid not null references public.dogs (id) on delete cascade,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  -- 'outside_room' = outside the closed bedroom, 'in_room' = in the bedroom but
  -- not on the bed, 'on_bed' = on the bed.
  location text not null check (location in ('outside_room', 'in_room', 'on_bed')),
  notes text,
  created_at timestamptz not null default now(),
  constraint nights_range check (ended_at > started_at)
);

create index nights_dog_started_idx on public.nights (dog_id, started_at desc);

alter table public.nights enable row level security;

create policy nights_owner_all on public.nights
  for all using (
    exists (select 1 from public.dogs d where d.id = dog_id and d.owner_id = auth.uid())
  ) with check (
    exists (select 1 from public.dogs d where d.id = dog_id and d.owner_id = auth.uid())
  );

-- ------------------------------------------------------ overall_sessions

-- Overall protocol session: the mat is moved on the floor plan, the
-- final position is the generalization variable (does he succeed everywhere
-- or just next to the couch?). Goal 2/day.
create table public.overall_sessions (
  id uuid primary key default gen_random_uuid(),
  dog_id uuid not null references public.dogs (id) on delete cascade,
  at timestamptz not null default now(),
  duration_minutes integer not null check (duration_minutes > 0),
  treats_count integer not null default 0 check (treats_count >= 0),
  notes text,
  -- Mat position in map units + readable zone.
  mat_x numeric not null,
  mat_y numeric not null,
  mat_space text not null,
  created_at timestamptz not null default now()
);

create index overall_sessions_dog_at_idx on public.overall_sessions (dog_id, at desc);

alter table public.overall_sessions enable row level security;

create policy overall_sessions_owner_all on public.overall_sessions
  for all using (
    exists (select 1 from public.dogs d where d.id = dog_id and d.owner_id = auth.uid())
  ) with check (
    exists (select 1 from public.dogs d where d.id = dog_id and d.owner_id = auth.uid())
  );

-- ----------------------------------------------------------- summary view

-- The view exposes the new session fields (training filters).
-- Drop + create: `create or replace` cannot insert columns in the
-- middle of the existing list.
drop view public.session_summaries;
create view public.session_summaries
with (security_invoker = true) as
select
  s.id as session_id,
  s.dog_id,
  s.started_at,
  s.ended_at,
  s.trigger,
  s.notes,
  s.solitude_type,
  s.is_exercise,
  s.departure_state,
  s.departure_type,
  s.returned_during_vocalization,
  count(e.id)::int as episode_count,
  coalesce(sum(extract(epoch from e.ended_at - e.started_at)), 0)::real as total_vocal_seconds,
  coalesce(sum(extract(epoch from e.ended_at - e.started_at)) filter (where e.kind = 'bark'), 0)::real as bark_seconds,
  coalesce(sum(extract(epoch from e.ended_at - e.started_at)) filter (where e.kind = 'howl'), 0)::real as howl_seconds,
  coalesce(sum(extract(epoch from e.ended_at - e.started_at)) filter (where e.kind = 'whine'), 0)::real as whine_seconds,
  coalesce(max(extract(epoch from e.ended_at - e.started_at)), 0)::real as longest_episode_seconds,
  -- Key separation-anxiety metric: delay before the first vocalization.
  extract(epoch from min(e.started_at) - s.started_at)::real as time_to_first_vocalization_seconds,
  case
    when extract(epoch from coalesce(s.ended_at, now()) - s.started_at) > 0 then
      greatest(0, 100 * (1 - coalesce(sum(extract(epoch from e.ended_at - e.started_at)), 0)
        / extract(epoch from coalesce(s.ended_at, now()) - s.started_at)))::real
  end as calm_percent
from public.sessions s
left join public.vocal_episodes e on e.session_id = s.id
group by s.id;
