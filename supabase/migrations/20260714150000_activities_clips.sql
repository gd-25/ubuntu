-- Activities (walks, meals…) + episode video clips.

-- --------------------------------------------------------------- activities

create table public.activities (
  id uuid primary key default gen_random_uuid(),
  dog_id uuid not null references public.dogs (id) on delete cascade,
  kind text not null check (kind in ('walk', 'meal', 'play', 'other')),
  at timestamptz not null default now(),
  notes text,
  created_at timestamptz not null default now()
);

create index activities_dog_at_idx on public.activities (dog_id, at desc);

alter table public.activities enable row level security;

create policy activities_owner_all on public.activities
  for all using (
    exists (select 1 from public.dogs d where d.id = dog_id and d.owner_id = auth.uid())
  ) with check (
    exists (select 1 from public.dogs d where d.id = dog_id and d.owner_id = auth.uid())
  );

-- ----------------------------------------------- after-the-fact sessions

-- The episode trigger only attaches on episode INSERT; when a session is
-- entered after the fact, orphan episodes that fall in its range are
-- attached to it.
create function public.attach_episodes_to_new_session()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.vocal_episodes e
  set session_id = new.id
  where e.session_id is null
    and e.dog_id = new.dog_id
    and e.started_at >= new.started_at
    and (new.ended_at is null or e.started_at <= new.ended_at);
  return new;
end;
$$;

create trigger sessions_attach_existing_episodes
after insert on public.sessions
for each row execute function public.attach_episodes_to_new_session();

-- ---------------------------------------------------------------- clips

-- Private bucket; the agent writes with the service key, the app reads via signed URL.
insert into storage.buckets (id, name, public)
values ('clips', 'clips', false)
on conflict (id) do nothing;

-- Read access for the dog's owner only (path: {dog_id}/{episode_id}.mp4).
-- ⚠️ `objects.name` must be qualified: in the sub-select, a bare `name`
-- would mean dogs.name (the dog's name) and the policy would never match.
create policy clips_owner_read on storage.objects
  for select using (
    bucket_id = 'clips'
    and exists (
      select 1 from public.dogs d
      where d.owner_id = auth.uid()
        and (storage.foldername(objects.name))[1] = d.id::text
    )
  );
