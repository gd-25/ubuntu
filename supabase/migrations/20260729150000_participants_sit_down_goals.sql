-- Participants of a SOLO session (who takes part in the exercise; an absent
-- person was not in the apartment at all), sit/down markers in addition
-- to the historical relief marker, and configurable daily goals.

-- ------------------------------------------------------------- sessions

alter table public.sessions
  add column participants text[] not null default '{greg,fiona}';

-- ------------------------------------------------------ observed_events

-- 'sit' and 'down': the two possible relief markers;
-- 'relief' is kept for old rows.
alter table public.observed_events drop constraint observed_events_kind_check;
alter table public.observed_events add constraint observed_events_kind_check
  check (kind in ('relief', 'panic', 'sit', 'down'));

-- ------------------------------------------------------------ dog_goals

-- Daily goals, editable in Settings (one row per dog;
-- no row = the app's default values).
create table public.dog_goals (
  dog_id uuid primary key references public.dogs (id) on delete cascade,
  cues_per_day int not null default 10,
  overalls_per_day int not null default 1,
  semi_solo_minutes_per_day int not null default 60,
  solo_minutes_per_day int not null default 15,
  updated_at timestamptz not null default now()
);

alter table public.dog_goals enable row level security;

create policy dog_goals_member_all on public.dog_goals
  for all using (public.is_dog_member(dog_id)) with check (public.is_dog_member(dog_id));
