-- Target duration of an alone session (chosen at start in the
-- SoloPicker, suggested by the progression level). Purely informational:
-- tells "we aimed for 15 min" apart from "we had to leave for 2 h".
alter table public.sessions
  add column if not exists target_minutes integer;
