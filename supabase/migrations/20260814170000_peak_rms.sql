-- Live episodes: the agent inserts the episode as soon as it starts, then extends it.
-- peak_rms = max volume (RMS 0..1) produced during the episode, the variable
-- that really matters (intensity), more than the bark/howl/whine family.
alter table public.vocal_episodes add column if not exists peak_rms real;

-- Note: the notification webhook (notify_rules_webhook function + triggers)
-- only lives on the hosted project (it holds the webhook secret).
-- With live episodes, it also listens to the UPDATE that takes the episode
-- past the 3-minute threshold ("long episode" rule).
