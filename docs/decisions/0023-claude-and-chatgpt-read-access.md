# 0023: Claude and ChatGPT read the library through an MCP server in Brain

Date: 2026-12-29. Status: proposed, accepted with Wasim's yes on its PR (part of #446, Lane 4). Adds a second way to sign in, one dependency (`@cloudflare/workers-oauth-provider@1.5.0`), operations migration 0026 and, once it's switched on, one KV namespace.

## Context

People already work in Claude and ChatGPT. Both add a remote MCP server by URL and sign each person in with OAuth. The library should be readable there, with the same access rules, and nothing else should change.

## Decision

- **Two read-only tools, `search` and `fetch`,** in the shape OpenAI documents. No ask tool, no writes, no model calls, and documents only, never chats. They run the library's own queries as the person, so there's no second access path. A document the person can't read answers exactly like one that doesn't exist.
- **Brain decides everything.** OAuth, the consent checks and MCP live in Brain. The web Worker has thin routes (`/mcp`, `/oauth/token`, `/oauth/register` and two `/.well-known` files) that bound a request and forward it without cookies, plus the consent page `/oauth/authorize`.
- **D1 says whether a connection is live; KV only holds sign-in codes, tokens (hashed) and registrations.** KV can serve an old value for a minute, so it never decides access. Each request reads the switch, the connection and the person's current roles and groups from D1. Disconnecting, removing a person and turning it off therefore apply to the next request. Turning it off and on again brings no old connection back.
- **One append-only table, `connected_app_events`, is the record and the audit:** register, connect, refresh, search, fetch and disconnect. No search words, document text or tokens.
- **Lifetimes:** access tokens 1 hour, refresh tokens 30 days unused, self-registered apps 60 days unused. Refresh tokens rotate: each use returns a new one, and the previous one stays valid until the new one is first used, so an app that loses an answer can ask again. Disconnect ends both at once.
- **Off by default,** and only where identity is by session, a public origin is set and the token store is bound. Loopback and the demo have neither. Until then its paths answer 404 and Settings shows no row.

## What the library leaves to us

Checked in its 1.5.0 source:

- It advertises scopes but doesn't enforce them, and lets an app with a secret skip PKCE. We check `library:read` on each request and refuse any request without S256.
- The consent page is ours. The app's name is untrusted text, shown with the domain that publishes it (or "We can't check it") and the host it goes back to. The answer is a same-origin JSON request naming the account shown, no other site can frame the page, consent is asked every time, and a bad request is never redirected.
- It limits a client metadata fetch to 5 KB and 10 seconds with no redirects, and an app's published keys to 64 KB and 10 seconds. One happens when a signed-in person opens or answers the consent page, and at the token endpoint for a code or token that matches its stored grant and app: Brain checks those first and answers `invalid_grant` otherwise, or an empty 200 for a token given back that's already gone. Brain's `global_fetch_strictly_public` keeps fetches off private addresses. Only `claude.ai` and `chatgpt.com` apps get a day's fallback copy in KV. An app that signs its token requests leaves a short-lived marker there for each.
- Brain writes the library's console warnings as a code, like its other log lines.
- Anyone may register an app, so there's a limit per address, 30 an hour in total and an 8 KB body.

## Rejected

- **A separate public Worker:** one more thing to deploy, and a second place that decides access.
- **OAuth in the web Worker:** its entry is OpenNext's build output, and it would need its own view of who may read what.
- **Tokens in D1 or a Durable Object:** the library is written for KV. A stand-in would be our own security code.
- **The MCP SDK in Brain:** about 550 KB on every cold start for four methods. The flow test drives our handler with the SDK's client.
- **Long access tokens or remembered consent:** fewer steps, but harder to take back.

## What follows

- The text of documents people open goes to Anthropic or OpenAI. The consent page and Settings say so.
- 60 lookups a minute per person. Past it the app is told to wait.
- The token endpoint has no per-address limit, because Claude and ChatGPT call it for everyone from shared addresses. A code or token with no stored grant costs one KV read, or two when it's a token given back; one in another shape costs none.
- A flood of registrations can use up the hour's 30. Apps with a published identity, as Claude and ChatGPT have, don't register and still connect.
- An app that drops its own tokens stays listed until the person disconnects it or 30 days pass.
- The MCP versions served are 2025-03-26 to 2025-11-25. Newer clients fall back to them.
