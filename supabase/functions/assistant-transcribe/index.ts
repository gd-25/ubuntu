// assistant-transcribe: voice dictation for the chat. Receives a short audio
// (expo-audio m4a encoded as base64), transcribes it via Voxtral and returns
// the text. The app shows the transcript in the input field for
// review before sending.
//
// Called from the app: POST { audio_base64, filename? } with the JWT (verify_jwt).

import { transcribe } from "../_shared/mistral.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
};

/** ~10 MB of decoded audio max (plenty for a few minutes of dictation). */
const MAX_BYTES = 10 * 1024 * 1024;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });

  try {
    const { audio_base64, filename } = await req.json();
    if (!audio_base64) {
      return Response.json({ error: "audio_base64 requis" }, { status: 400, headers: CORS });
    }
    const bytes = Uint8Array.from(atob(audio_base64), (c) => c.charCodeAt(0));
    if (bytes.byteLength > MAX_BYTES) {
      return Response.json({ error: "audio trop volumineux" }, { status: 413, headers: CORS });
    }
    const name = typeof filename === "string" && filename ? filename : "dictee.m4a";
    const text = await transcribe(new Blob([bytes]), name);
    return Response.json({ text }, { headers: CORS });
  } catch (e) {
    console.error("assistant-transcribe:", e);
    return Response.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500, headers: CORS },
    );
  }
});
