// close-session: called by the app at the end of a session.
// Closes the session, computes the summary and sends the recap notification, e.g.:
// "Milo est resté seul 2 h 10, il a vocalisé 14 min sur 8 épisodes."
//
// Called from the app: supabase.functions.invoke('close-session', { body: { session_id } })
// (user JWT verified: deploy WITHOUT --no-verify-jwt.)

import { createClient } from "npm:@supabase/supabase-js@2";
import { formatDuration, sendExpoPush } from "../_shared/push.ts";

/** Gap between session end ↔ last episode below which we consider we
 * came back during/right after a vocalization. */
const RETURN_SILENCE_THRESHOLD_MS = 30_000;

Deno.serve(async (req) => {
  const { session_id } = await req.json();
  if (!session_id) {
    return Response.json({ error: "session_id requis" }, { status: 400 });
  }

  // "User" client: RLS policies guarantee one can only close
  // one's own sessions.
  const userClient = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: req.headers.get("Authorization")! } } },
  );

  const { data: session, error: updateError } = await userClient
    .from("sessions")
    .update({ ended_at: new Date().toISOString() })
    .eq("id", session_id)
    .is("ended_at", null)
    .select("id, dog_id, started_at, ended_at, kind")
    .single();
  if (updateError || !session) {
    return Response.json(
      { error: "session introuvable ou déjà close" },
      { status: 404 },
    );
  }

  // "Came back on silence" is computed, not entered: the session ends when
  // the door opens. If the last vocal episode ended
  // less than 30 s before the end (or overlaps it), we came back
  // during/right after a vocalization.
  const { data: lastEpisode } = await userClient
    .from("vocal_episodes")
    .select("ended_at")
    .eq("session_id", session_id)
    .eq("dismissed", false)
    .order("ended_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const returnedDuringVocalization = lastEpisode
    ? Date.parse(session.ended_at) - Date.parse(lastEpisode.ended_at) <
      RETURN_SILENCE_THRESHOLD_MS
    : false;
  await userClient
    .from("sessions")
    .update({ returned_during_vocalization: returnedDuringVocalization })
    .eq("id", session_id);

  const { data: summary } = await userClient
    .from("session_summaries")
    .select("*")
    .eq("session_id", session_id)
    .single();
  const { data: dog } = await userClient
    .from("dogs")
    .select("name, owner_id")
    .eq("id", session.dog_id)
    .single();

  // Push recap.
  const name = dog?.name ?? "Le chien";
  const aloneSeconds =
    (Date.parse(session.ended_at) - Date.parse(session.started_at)) / 1000;
  const vocalSeconds = summary?.total_vocal_seconds ?? 0;
  const episodes = summary?.episode_count ?? 0;

  // Night session: the family slept at home, Ubuntu was not "alone".
  const isNight = session.kind === "night";
  let body: string;
  if (isNight) {
    body = episodes === 0
      ? `Nuit de ${formatDuration(aloneSeconds)} : ${name} n'a fait aucun bruit 🌙`
      : `Nuit de ${formatDuration(aloneSeconds)} : ${name} a vocalisé ${formatDuration(vocalSeconds)} sur ${episodes} épisode(s).`;
  } else if (episodes === 0) {
    body = `${name} est resté seul ${formatDuration(aloneSeconds)} et est resté calme tout du long 🎉`;
  } else {
    body = `${name} est resté seul ${formatDuration(aloneSeconds)}, il a vocalisé ${formatDuration(vocalSeconds)} sur ${episodes} épisode(s)`;
    const longest = summary?.longest_episode_seconds ?? 0;
    if (longest >= 60) {
      body += `, dont ${formatDuration(longest)} d'affilée`;
    }
    body += ".";
  }

  const { data: tokens } = await userClient
    .from("push_tokens")
    .select("expo_token");
  await sendExpoPush((tokens ?? []).map((t) => t.expo_token), {
    title: isNight ? "🌙 Récap de la nuit" : "🐾 Récap de la session",
    body,
    data: { session_id },
  });

  return Response.json({ summary, recap: body });
});
