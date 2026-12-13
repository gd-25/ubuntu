-- Overall becomes a simple training "Exercise": no more
-- mat positioning when recording. The mat columns stay
-- for old sessions but become optional.

alter table public.overall_sessions alter column mat_x drop not null;
alter table public.overall_sessions alter column mat_y drop not null;
alter table public.overall_sessions alter column mat_space drop not null;

-- ------------------------------------------------------------- sessions

-- Location PER PARTICIPANT during the session (Fiona can be in the
-- hallway while Greg is downstairs). `human_location` becomes
-- legacy (old sessions keep it for reading).
alter table public.sessions
  add column greg_location text check (greg_location in ('couloir', 'en_bas', 'dehors')),
  add column fiona_location text check (fiona_location in ('couloir', 'en_bas', 'dehors'));
