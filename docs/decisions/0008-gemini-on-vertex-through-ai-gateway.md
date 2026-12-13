# 0008: The answer model moves to Gemini 3.8 Flash on Vertex AI, through AI Gateway on Wasim's own Vertex account

Date: 2026-12-12. Status: built (#157, fleet `fleet/production-polish`); on for staging since #184 (2026-12-13), off elsewhere. Wasim waived the eval for the staging flip (2026-12-13): the smoke test below gates it, and the Gemini vs DeepSeek eval moves to a later milestone. Lane 4 under Wasim's standing OK of 2026-12-12 (#159).

## Context

The answer model is DeepSeek V4.1 Flash on Workers AI (118/120 on the Northwind battery, 2026-10-25). Wasim wants Gemini 3.8 Flash, billed to his Google Cloud Vertex credits, not to Cloudflare. The master plan keeps model inference replaceable behind AI Gateway and lets the agent model be reached through it, as long as it clears the same quality, tool-use, latency and cost gates (§1). Embeddings (BGE-M3) and the reranker stay on Workers AI: retrieval is locked and measured.

## Decision

- **Billing route.** Brain calls AI Gateway's provider-native Vertex path (`/v1/{account}/{gateway}/google-vertex-ai/v1/projects/{project}/locations/{location}/...`). The Vertex service account key is stored in the gateway as a BYOK provider key (Google Vertex AI, alias `default`), so Vertex bills the request to Wasim's project. The gateway has Authenticated Gateway and **Require provider credentials** on, and every request also sends `cf-aig-no-wholesale: true`, so a missing key fails with HTTP 400 instead of falling back to Cloudflare Unified Billing ([Unified Billing](https://developers.cloudflare.com/ai-gateway/features/unified-billing/), [BYOK](https://developers.cloudflare.com/ai-gateway/configuration/bring-your-own-keys/), [Vertex](https://developers.cloudflare.com/ai-gateway/usage/providers/vertex/)).
- **Not used:** `env.AI.run` with a gateway, `/ai/v1/chat/completions` and the `/compat` endpoint, which bill through Unified Billing or need a key on each request.
- **Request shape.** Vertex's OpenAI-compatible endpoint (`endpoints/openapi/chat/completions`, model `google/gemini-3.8-flash`) through the passthrough, the same message and tool shape the Workers AI path sends, without streaming ([Vertex OpenAI compatibility](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/start/openai)). Cloudflare doesn't document passthrough of `endpoints/openapi`, so the smoke test decides. **Fallback:** Vertex's native `:generateContent` on the same passthrough, documented by Cloudflare, with a Gemini request mapping behind the same runner interface.
- **Own client, not pi-ai's.** pi-ai's OpenAI client drops Gemini's `extra_content.google.thought_signature` on tool calls, and Gemini 3 answers HTTP 400 when the current turn's signature is missing ([thought signatures](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/thought-signatures)). So the gateway runner is a small `fetch` client (`src/lib/models/vertex-gateway-chat-model.ts`) that keeps the signature on the tool call and sends it back. It sends no `Authorization` header: the gateway would take one as the provider key and skip the stored one. pi-ai's Vertex provider needs Google credentials files and refuses a custom fetch, so it can't run on Workers.
- **Decoding.** Temperature stays at Gemini 3's default 1.0, which Google strongly recommends; seed 7 stays. Thinking can't be turned off on 3.8 Flash (MINIMAL is refused), so every call runs at LOW unless a caller sets an effort, and quote extraction gets the larger completion cap mandatory-reasoning models get. The eval run confirms or changes both.
- **Selection by config.** Brain's `CHAT_BACKEND` var picks `workers-ai` or `vertex-gateway`; this PR sets `workers-ai` in every environment. `vertex-gateway` needs `CLOUDFLARE_ACCOUNT_ID`, `AI_GATEWAY_ID`, `AI_GATEWAY_TOKEN` and `VERTEX_PROJECT_ID` (Brain secrets from the GitHub Environment) plus `VERTEX_LOCATION` (a var, `global` by default) and fails every request, health included, if one is missing. It never falls back to DeepSeek. The agent loop, citation repair and coverage all use the selected model; an eval-only override still runs its Workers AI candidate. The public demo stays model-free and refuses any gateway setting.
- **Token usage.** Each answer stores the input, output, cached and reasoning tokens its turn spent over every chat call (operations migration 0020). A figure the provider didn't report stays NULL, never 0. Overview shows tokens per model and per day.

## Options considered

- **Workers AI's own Gemini route or Unified Billing:** one binding, but Cloudflare bills the model, which is what Wasim wants to avoid.
- **pi-ai's OpenAI client with headers and an injected fetch:** less code, but loses thought signatures (above).
- **Vertex directly, without the gateway:** needs a Google OAuth token minted in the Worker from the service account key, which would then live in a Worker secret, and loses the gateway's logs and token telemetry.

## What follows

Wasim's setup and the smoke test are in `docs/runbooks/operations.md` ("Turning on Gemini"). A model change is a prompt-and-model change under `REVIEW.md`, so the flip PR carries a Northwind eval run on Gemini under a cap Wasim approves. With real usage the agent's token budgets (32,000 input, 4,000 output per run, `src/lib/agent/budgets.ts`) start to bind, since Workers AI messages report 0: the eval run shows whether they need raising.
