-- Semi solo (Ubuntu alone in one room, the human in another),
-- velcro activity (clingy dog) and app improvement notes.

-- ----------------------------------------------------------- activities

-- Velcro: Ubuntu being clingy (start/end time + notes).
alter table public.activities drop constraint activities_kind_check;
alter table public.activities add constraint activities_kind_check
  check (kind in ('walk', 'meal', 'play', 'mat', 'fake_cue', 'care', 'velcro', 'other'));

-- ---------------------------------------------------- semi_solo_sessions

-- Semi solo session entered after the fact: Ubuntu alone in one room
-- while a human is in another. Just start, end and notes.
-- Goal: 1 h per day.
create table public.semi_solo_sessions (
  id uuid primary key default gen_random_uuid(),
  dog_id uuid not null references public.dogs (id) on delete cascade,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  notes text,
  created_at timestamptz not null default now()
);

alter table public.semi_solo_sessions enable row level security;

create policy semi_solo_sessions_member_all on public.semi_solo_sessions
  for all using (public.is_dog_member(dog_id)) with check (public.is_dog_member(dog_id));

-- ------------------------------------------------------ app_improvements

-- App improvement ideas, entered in Settings (plain storage).
create table public.app_improvements (
  id uuid primary key default gen_random_uuid(),
  dog_id uuid not null references public.dogs (id) on delete cascade,
  content text not null,
  created_at timestamptz not null default now()
);

alter table public.app_improvements enable row level security;

create policy app_improvements_member_all on public.app_improvements
  for all using (public.is_dog_member(dog_id)) with check (public.is_dog_member(dog_id));
