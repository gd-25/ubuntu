-- House map (retro design): avatar positions on the floor plan,
-- typed alone sessions, walks with a duration, meals as a fraction of a ration.

-- ------------------------------------------------------------- sessions

-- Alone type: 'away' = the humans have left the house,
-- 'in_home' = Ubuntu is isolated in one room, humans in another room.
-- Null for historical sessions / sessions created outside the map.
alter table public.sessions
  add column solitude_type text check (solitude_type in ('away', 'in_home'));

-- ----------------------------------------------------------- activities

-- Walk: at = start, ended_at = back home (null while in progress).
alter table public.activities add column ended_at timestamptz;
alter table public.activities
  add constraint activities_ended_after check (ended_at is null or ended_at >= at);

-- Meal: fraction of the ration (0.25 / 0.5 / 0.75 / 1).
alter table public.activities
  add column meal_fraction numeric check (meal_fraction > 0 and meal_fraction <= 1);

-- ------------------------------------------------------ avatar_positions

-- Position of each family member on the house floor plan.
-- Synced in real time between phones.
create table public.avatar_positions (
  dog_id uuid not null references public.dogs (id) on delete cascade,
  person text not null check (person in ('greg', 'fiona', 'ubuntu')),
  space text not null check (space in ('bureau', 'chambre', 'salon', 'balcon', 'dehors')),
  updated_at timestamptz not null default now(),
  primary key (dog_id, person)
);

alter table public.avatar_positions enable row level security;

create policy avatar_positions_owner_all on public.avatar_positions
  for all using (
    exists (select 1 from public.dogs d where d.id = dog_id and d.owner_id = auth.uid())
  ) with check (
    exists (select 1 from public.dogs d where d.id = dog_id and d.owner_id = auth.uid())
  );

alter publication supabase_realtime add table public.avatar_positions;

-- Realtime: full payload on UPDATE (otherwise only the PK is sent).
alter table public.avatar_positions replica identity full;

-- Sessions in realtime too: the other phone sees the session
-- start/end without reloading.
alter publication supabase_realtime add table public.sessions;
alter table public.sessions replica identity full;
