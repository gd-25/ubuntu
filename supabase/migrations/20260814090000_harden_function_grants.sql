-- Hardening: SECURITY DEFINER trigger functions must not be
-- callable via /rest/v1/rpc/ by anon/authenticated (Supabase advisor 0028/0029).
-- Triggers keep working: running a trigger does not go through
-- the caller's EXECUTE privilege. is_dog_member() stays executable:
-- it is evaluated in RLS policies with the user's privileges.

revoke execute on function public.attach_episode_to_session() from public, anon, authenticated;
revoke execute on function public.attach_episodes_to_new_session() from public, anon, authenticated;
grant execute on function public.attach_episode_to_session() to service_role;
grant execute on function public.attach_episodes_to_new_session() to service_role;

-- notify_rules_webhook only exists on the hosted project (pg_net webhook set up
-- by hand), hence a conditional revoke so this replays on a fresh database.
do $$
begin
  if to_regprocedure('public.notify_rules_webhook()') is not null then
    revoke execute on function public.notify_rules_webhook() from public, anon, authenticated;
    grant execute on function public.notify_rules_webhook() to service_role;
  end if;
end $$;
