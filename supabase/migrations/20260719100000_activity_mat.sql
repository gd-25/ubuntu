-- New activity type 'mat': Ubuntu went to his mat (living room).
-- We encourage this behavior, every visit is counted.

alter table public.activities drop constraint activities_kind_check;
alter table public.activities add constraint activities_kind_check
  check (kind in ('walk', 'meal', 'play', 'mat', 'other'));
