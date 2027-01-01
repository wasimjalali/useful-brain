# 0006: The GitHub connector token is stored envelope-encrypted in D1

Date: 2026-12-10. Status: accepted with the [GitHub connector plan](https://github.com/wasimjalali/useful-brain/blob/c3c4efe17a6dd8f85cd34addeb69640fd1b62d2a/docs/plans/2026-12-10-github-connector.md) (Wasim's yes on #102, 2026-12-10). Auth choice decided by Wasim on 2026-12-10. Revised after the decider review on PR #102 (findings M2 and M3).

## Context

The master plan keeps secret values out of D1: stored connector config may only name a `CONNECTOR_*` Worker secret binding (§3, §6 Ingestion), Worker secrets hold connector service credentials (§8), and per-user OAuth tokens are a later milestone that needs envelope encryption, rotation, revocation and least-privilege scopes (§8). Issue #85 wants an admin to connect GitHub in Settings with a fine-grained personal access token that each operator sets up (Wasim, 2026-12-10; no GitHub App), with tokens envelope-encrypted at rest.

## Decision

- The connector authenticates with a fine-grained personal access token scoped to one repository with Contents: Read-only (plus the Metadata: Read-only GitHub always adds). Classic tokens are refused.
- The operator enters the token in Settings. Brain checks it against GitHub, encrypts it with a per-token AES-256-GCM data key, wraps that key with RSA-OAEP-256 under a public key and stores only the ciphertext, IV, wrapped key and key id in a `connectors` row in corpus D1.
- Only Ingestion can decrypt: it holds the private key as the Worker secret `CONNECTOR_TOKEN_PRIVATE_KEY`, declared under `secrets.required` in every Ingestion Wrangler block, since `secrets` isn't inherited by environments ([Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/)). Brain holds only the public key, as a plain var.
- **Key validation.** Brain's public key lives in a committed config of a public repository, so a pasted private key would publish it. Brain refuses to encrypt when the JWK carries any private member (`d`, `p`, `q`, `dp`, `dq`, `qi`), isn't RSA or has a modulus under 3072 bits.
- **Key id.** The key id is the [RFC 7638](https://www.rfc-editor.org/rfc/rfc7638) JWK thumbprint: SHA-256 over the required RSA members `e`, `kty` and `n` in that order with no whitespace, base64url-encoded. Both Workers compute it in code from the key they hold, so there's no separate key id setting to drift.
- **Import.** Ingestion imports the private key with `extractable: false` and `unwrapKey` usage only, and the unwrapped data key as non-extractable with `decrypt` only. Brain imports the public key with `wrapKey` only. Web Crypto's `extractable` flag stops `exportKey` and `wrapKey` from exporting a key ([`importKey`](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/importKey)), and Workers support RSA-OAEP import, wrap and unwrap ([Workers Web Crypto](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/)).
- **Removal, not shredding.** Disconnect NULLs the encrypted columns. That removes the token from the live database only. The private key isn't destroyed, and D1 Time Travel is always on and can restore a database to any minute of the last 30 days on Workers Paid (7 days on Free) ([Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)), so the ciphertext stays recoverable for that window. Disconnect and Replace token therefore tell the operator the old token is only dead once it's deleted on GitHub.
- A revoked or rejected token, an unknown key id or a missing or invalid secret fails closed before any GitHub call.

**Threat model.** The envelope protects the token against a read of corpus D1 alone: an export, a Time Travel restore or a query bug in Brain. It doesn't protect against someone who holds both the Ingestion secret and D1 access; deleting the token on GitHub is the control for that.

This replaces, for this connector only, the master plan's rule that a stored connector may only reference a Worker secret binding. Every other stored connector config still goes through `sanitizeStoredConfig`.

## Options considered

- **The token as a Worker secret** (`CONNECTOR_GITHUB_TOKEN`, referenced from config): matches the master plan as written, with no ciphertext in D1. But the token is entered and rotated with Wrangler instead of Settings, and Settings can't connect or disconnect GitHub. Rejected because #85 asks for both.
- **One symmetric key on Brain and Ingestion:** simpler by one key type, but Brain, which runs the model loop and handles user input, could then decrypt every stored token. Rejected for least privilege.
- **A GitHub App:** finer, short-lived installation tokens, but more setup and a private key per deployment. Wasim chose the personal token.

## What follows

PR 2 of the plan adds the `connectors` table, the envelope code with the key checks and the Wrangler declarations. The master plan's §6 Ingestion and §8 secrets bullets point here. The other connectors keep the master plan's rule, and a future OAuth connector reuses this envelope only through a new plan.
