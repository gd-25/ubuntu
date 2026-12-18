-- UBU-10 one-off data fix: two recent "hallway" solo sessions were in fact
-- nights. Run in the Supabase SQL editor AFTER the
-- 20261218120000_session_kind_night migration.

-- 1. Find them: solo sessions of the last 5 weeks where someone was in the
--    hallway, with their episode and clip counts. Pick the two nights.
select s.id,
       s.started_at at time zone 'Europe/Paris' as started_local,
       s.ended_at at time zone 'Europe/Paris' as ended_local,
       s.greg_location, s.fiona_location, s.human_location,
       count(e.id) as episodes,
       count(e.clip_path) as clips
from public.sessions s
left join public.vocal_episodes e on e.session_id = s.id
where s.kind = 'solo'
  and s.started_at > now() - interval '35 days'
  and 'couloir' in (s.greg_location, s.fiona_location, s.human_location)
group by s.id
order by s.started_at desc;

-- 2. Convert them: paste the two ids below, then run the block.
begin;

create temporary table ubu10_nights on commit drop as
select s.id, s.dog_id, s.started_at, s.ended_at
from public.sessions s
where s.id in ('<session-id-1>', '<session-id-2>');

-- Night session: not a training exercise, no human location.
update public.sessions s
set kind = 'night',
    is_exercise = false,
    greg_location = null,
    fiona_location = null,
    human_location = null,
    departure_state = null,
    target_minutes = null
from ubu10_nights n
where s.id = n.id;

-- No video at night: drop the clip links of the episodes...
update public.vocal_episodes e
set clip_path = null
from ubu10_nights n
where e.session_id = n.id;

-- ...and of the "other noises" heard during those nights (non-promoted ones
-- only exist for their clip, so they go).
delete from public.ambient_noises a
using ubu10_nights n
where a.dog_id = n.dog_id
  and a.started_at between n.started_at and coalesce(n.ended_at, now())
  and not a.promoted;

update public.ambient_noises a
set clip_path = null
from ubu10_nights n
where a.dog_id = n.dog_id
  and a.started_at between n.started_at and coalesce(n.ended_at, now())
  and a.promoted;

commit;
