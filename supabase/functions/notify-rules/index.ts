// notify-rules: triggered by a Database Webhook on vocal_episodes:
//   - INSERT: first episode of a session (the agent now inserts
//     the episode at its START → the "first vocalization" notification is immediate)
//   - UPDATE: when the live extension takes the episode past the
//     "long episode" threshold (the trigger only fires when crossing it)
//
// Setup (SQL trigger notify_rules_webhook on the hosted project):
//   - URL : https://<project>.functions.supabase.co/notify-rules
//   - header : x-webhook-secret = <WEBHOOK_SECRET>
// Deploy with:  supabase functions deploy notify-rules --no-verify-jwt
// Secrets:        supabase secrets set WEBHOOK_SECRET=... NOTIFY_MIN_EPISODE_MINUTES=3

import { createClient } from "npm:@supabase/supabase-js@2";
import { applyNotifyRules, type EpisodeRecord } from "../_shared/notify.ts";

Deno.serve(async (req) => {
  const secret = Deno.env.get("WEBHOOK_SECRET");
  if (secret && req.headers.get("x-webhook-secret") !== secret) {
    return new Response("Unauthorized", { status: 401 });
  }

  const payload = await req.json();
  const isInsert = payload.type === "INSERT";
  const isUpdate = payload.type === "UPDATE";
  if ((!isInsert && !isUpdate) || payload.table !== "vocal_episodes") {
    return Response.json({ skipped: true });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  const applied = await applyNotifyRules(supabase, payload.record as EpisodeRecord, {
    // The "first vocalization" rule only applies on INSERT; a live-extension
    // UPDATE must not trigger it again.
    firstEpisode: isInsert,
  });
  return Response.json({ applied });
});
