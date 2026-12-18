-- Night sessions (UBU-10): a session is either a solo session (Ubuntu left
-- alone, the training exercise) or a night session (the family sleeps; the
-- agent logs the noises Ubuntu makes but records no video).
alter table public.sessions
  add column kind text not null default 'solo'
  check (kind in ('solo', 'night'));

-- Today's solo minutes and the history filter on it.
create index sessions_dog_kind_started_idx on public.sessions (dog_id, kind, started_at desc);

-- The view exposes the kind so the stats can keep night sessions out.
-- New columns go at the end (create or replace view cannot reorder).
create or replace view public.session_summaries as
 select s.id as session_id,
    s.dog_id,
    s.started_at,
    s.ended_at,
    s.trigger,
    s.notes,
    s.solitude_type,
    s.is_exercise,
    s.departure_state,
    s.departure_type,
    s.returned_during_vocalization,
    count(e.id)::integer as episode_count,
    coalesce(sum(extract(epoch from e.ended_at - e.started_at)), 0::numeric)::real as total_vocal_seconds,
    coalesce(sum(extract(epoch from e.ended_at - e.started_at)) filter (where e.kind = 'bark'::text), 0::numeric)::real as bark_seconds,
    coalesce(sum(extract(epoch from e.ended_at - e.started_at)) filter (where e.kind = 'howl'::text), 0::numeric)::real as howl_seconds,
    coalesce(sum(extract(epoch from e.ended_at - e.started_at)) filter (where e.kind = 'whine'::text), 0::numeric)::real as whine_seconds,
    coalesce(max(extract(epoch from e.ended_at - e.started_at)), 0::numeric)::real as longest_episode_seconds,
    extract(epoch from min(e.started_at) - s.started_at)::real as time_to_first_vocalization_seconds,
        case
            when extract(epoch from coalesce(s.ended_at, now()) - s.started_at) > 0::numeric then greatest(0::numeric, 100::numeric * (1::numeric - coalesce(sum(extract(epoch from e.ended_at - e.started_at)), 0::numeric) / extract(epoch from coalesce(s.ended_at, now()) - s.started_at)))::real
            else null::real
        end as calm_percent,
    s.kind
   from public.sessions s
     left join public.vocal_episodes e on e.session_id = s.id and not e.dismissed
  group by s.id;

alter view public.session_summaries set (security_invoker = true);
