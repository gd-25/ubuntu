-- Semi solo was removed from the app (dropped on purpose from the training
-- flow): drop the table and the related daily goal.
drop table if exists public.semi_solo_sessions;
alter table public.dog_goals drop column if exists semi_solo_minutes_per_day;
