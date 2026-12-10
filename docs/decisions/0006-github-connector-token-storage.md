# 0006: The GitHub connector token is stored envelope-encrypted in D1

Date: 2026-12-10. Status: proposed; accepted when Wasim approves the [GitHub connector plan](../plans/2026-12-10-github-connector.md). Auth choice decided by Wasim on 2026-12-10.

## Context

The master plan keeps secret values out of D1: stored connector config may only name a `CONNECTOR_*` Worker secret binding (§3, §6 Ingestion), Worker secrets hold connector service credentials (§8), and per-user OAuth tokens are a later milestone that needs envelope encryption, rotation, revocation and least-privilege scopes (§8). Issue #85 wants an admin to connect GitHub in Settings with a fine-grained personal access token that each operator sets up (Wasim, 2026-12-10; no GitHub App), with tokens envelope-encrypted at rest.

## Decision

- The connector authenticates with a fine-grained personal access token scoped to one repository with Contents: Read-only (plus the Metadata: Read-only GitHub always adds). Classic tokens are refused.
- The operator enters the token in Settings. Brain checks it against GitHub, encrypts it with a per-token AES-256-GCM data key, wraps that key with RSA-OAEP-256 under a public key and stores only the ciphertext, IV, wrapped key and key id in a `connectors` row in corpus D1.
- Only Ingestion can decrypt: it holds the private key as the Worker secret `CONNECTOR_TOKEN_PRIVATE_KEY`. Brain holds only the public key, as plain vars.
- Disconnect NULLs the encrypted columns. A revoked or rejected token, an unknown key id or a missing secret fails closed before any GitHub call.

This replaces, for this connector only, the master plan's rule that a stored connector may only reference a Worker secret binding. Every other stored connector config still goes through `sanitizeStoredConfig`.

## Options considered

- **The token as a Worker secret** (`CONNECTOR_GITHUB_TOKEN`, referenced from config): matches the master plan as written, with no ciphertext in D1. But the token is entered and rotated with Wrangler instead of Settings, and Settings can't connect or disconnect GitHub. Rejected because #85 asks for both.
- **One symmetric key on Brain and Ingestion:** simpler by one key type, but Brain, which runs the model loop and handles user input, could then decrypt every stored token. Rejected for least privilege.
- **A GitHub App:** finer, short-lived installation tokens, but more setup and a private key per deployment. Wasim chose the personal token.

## What follows

PR 2 of the plan adds the `connectors` table, the envelope code and the Wrangler declarations. The master plan's §6 Ingestion and §8 secrets bullets point here. The other connectors keep the master plan's rule, and a future OAuth connector reuses this envelope only through a new plan.
