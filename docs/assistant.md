# The Expert: AI assistant (RAG + memory + validated inserts)

A virtual dog trainer specialized in separation anxiety, available in the
🧠 EXPERT tab of the app. Everything runs in Supabase + the Mistral API
(a single key, Edge Function secret `MISTRAL_API_KEY`): no other backend.

## Architecture

```
app (Expo)
 ├─ POST /functions/v1/assistant-chat        ← SSE (meta/status/delta/done/error)
 │    └─ Mistral Large + tools ──────────────→ reads via RLS (user JWT)
 │         get_sessions / get_session_detail    session_summaries, vocal_episodes…
 │         get_activities / get_nights /        activities (+ kinds training,
 │         get_exercises                        incident, health, note)
 │         search_library                       library_chunks (pgvector)
 │         save_memory / update_profile         assistant_memories / assistant_profiles
 │         propose_entries ──→ VALIDATE card in the app → INSERT activities
 │                              (the user writes, never the LLM)
 ├─ POST /functions/v1/assistant-transcribe  ← dictation (Voxtral, base64 m4a)
 └─ POST /functions/v1/assistant-ingest-doc  ← library by URL (PDF/HTML/text)
```

- **Models**: `mistral-large-latest` (conversation, can be overridden with the
  `MISTRAL_CHAT_MODEL` secret), `mistral-small-latest` (titles, memory
  extraction), `mistral-embed` (1024 dims), `voxtral-mini-latest` (dictation).
- **Three-tier memory**: the profile (`assistant_profiles`, always in
  context, editable in the app), lasting facts (`assistant_memories`,
  extracted automatically after each exchange, recalled by similarity),
  and structured data (`activities` & co, queryable: "how many times did we
  practice stop" = `commands @> '{stop}'`).
- **Shared conversations**: Greg and Fiona see the same conversations
  (RLS `is_dog_member`), and the assistant knows who is talking to it.
- **Database writes**: the `propose_entries` tool only proposes;
  the Edge Function normalizes (Paris time → UTC, validated kinds) and the app
  shows a VALIDATE/IGNORE card. The insert runs with the user's session
  (`created_via = 'assistant'`).
- **Library**: add by URL from the 📚 screen (server-side download → private
  `library` bucket → ~1600-character chunks → pgvector, HNSW index). Local
  PDFs would need expo-document-picker (a native module): left out on purpose
  to stay OTA-compatible.
- The assistant's prompts and answers are in French (family-facing, see UBU-7).

## Known pitfalls

- Expo Go < 57.0.9 crashes (SIGSEGV in worklets): let `expo start --go`
  install the right version on the simulator.
- The SSE response is consumed with `fetch` from `expo/fetch` (streaming),
  not React Native's global fetch.
- `assistant-chat` inserts the assistant message BEFORE `waitUntil` (title +
  memory extraction in the background).

## Phase 2 (to do)

Proactive coach: pg_cron + an Edge Function that cross-checks `greg_location`,
`dog_goals` and the day's sessions → dynamic notifications (« et si tu
laissais Boubou seul ? ») and an encouraging weekly summary. Reuses the same
expert prompt and the same tools, triggered by cron instead of a message.
