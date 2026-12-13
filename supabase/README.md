# Supabase backend (M3 + M5)

## Initial setup

```bash
# From the project root
supabase init          # generates supabase/config.toml (keep our migrations/functions)
supabase login
supabase link --project-ref <PROJECT_REF>

# Apply the schema (tables, RLS, trigger, view, realtime)
supabase db push
```

Then create the dog (dashboard SQL Editor, once you have signed in to the app
so that `auth.users` contains your user):

```sql
insert into dogs (owner_id, name)
values ((select id from auth.users limit 1), 'Milo')
returning id;   -- → DOG_ID to put in agent/.env
```

> The app can also create the dog from the Settings screen.

## Edge Functions (M5)

```bash
# Shared function secrets
supabase secrets set \
  WEBHOOK_SECRET=$(openssl rand -hex 24) \
  AGENT_SECRET=$(openssl rand -hex 24) \
  NOTIFY_MIN_EPISODE_MINUTES=3 \
  NOTIFY_FIRST_EPISODE=true

# Deployment
supabase functions deploy close-session                     # user JWT verified
supabase functions deploy notify-rules --no-verify-jwt      # protected by WEBHOOK_SECRET
supabase functions deploy ingest-episode --no-verify-jwt    # protected by AGENT_SECRET
```

### Database webhook → notify-rules

Dashboard → **Database → Webhooks** → Create:

- Table: `vocal_episodes`, event: **INSERT**
- Type: HTTP Request, method POST
- URL: `https://<PROJECT_REF>.functions.supabase.co/notify-rules`
- Header: `x-webhook-secret: <WEBHOOK_SECRET>`

## Notification rules

The messages are sent in French (family-facing text, see UBU-7).

| Rule | Trigger | Message |
|---|---|---|
| `long_episode` | episode ≥ `NOTIFY_MIN_EPISODE_MINUTES` (default 3 min) | « Ça fait X min qu'il aboie » |
| `first_episode` | first episode of a session (can be turned off with `NOTIFY_FIRST_EPISODE=false`) | « Première vocalise depuis ton départ » |
| recap | end of session (`close-session`) | « Milo est resté seul 2 h 10, il a vocalisé 14 min sur 8 épisodes » |

Anti-spam: max 1 notification / 10 minutes / rule (`notification_log` table).

## Architecture notes

- The agent writes **directly** via PostgREST with the service key (v1
  choice, the simplest). `ingest-episode` is the recommended alternative if
  you want validation + notifications without a webhook: point the agent at it
  with the `x-agent-secret` header instead of the REST API.
- The `vocal_episodes_attach_session` trigger attaches each episode to the
  dog's open session; episodes outside a session keep `session_id null`
  (kept on purpose: the dog also vocalizes when we are home).
- The `session_summaries` view carries the key metrics, including
  **time-to-first-vocalization** (separation anxiety) and the % of calm time.
- RLS owner-only everywhere; the app reads with the anon key + JWT, the agent
  writes as service role.
