-- Journal day notes: one free text per day (e.g. where Ubuntu was
-- if he was not at home). Edited via the pencil next to
-- each day, included in the text export for LLMs.

create table public.day_notes (
  id uuid primary key default gen_random_uuid(),
  dog_id uuid not null references public.dogs (id) on delete cascade,
  day date not null,
  content text not null,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (dog_id, day)
);

alter table public.day_notes enable row level security;

create policy day_notes_member_all on public.day_notes
  for all using (public.is_dog_member(dog_id)) with check (public.is_dog_member(dog_id));
