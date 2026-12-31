import {
  authorizationErrorRedirect,
  AuthorizationError,
  CimdFetchError,
  insufficientScope,
  OAuthAuthorizationServer,
  OAuthError,
  OAuthResourceServer,
  type AuthRequest,
  type Grant,
  type Token,
} from "@cloudflare/workers-oauth-provider";

import type { DirectoryRecord } from "../../../../src/lib/auth/principal";
import { boundedBody } from "../../../../src/lib/cf/bounded-body";
import { writeOperationalLog } from "../../../../src/lib/cf/operational-log";
import { WorkerValidationError } from "../../../../src/lib/cf/worker-errors";
import { AUTHORIZE_PATH, type ConnectDecision, type ConnectRequest } from "../../../../src/lib/contracts/connected-apps";
import { sha256Hex } from "../../../../src/lib/ingest/digests";
import {
  connectedAppsOn,
  IDLE_DAYS,
  loadConnectedPerson,
  recordRefresh,
  recordRegistration,
  startConnection,
  type ApprovedConnection,
} from "../../../../src/lib/store/connected-apps";
import { newBoundedId, type OperationsDatabase } from "../../../../src/lib/store/conversations";
import { READ_SCOPE, type ConnectedAppsRuntime } from "./config";
import { withLibraryWarnings } from "./library-warnings";
import { handleMcp } from "./mcp";

const DAY = 24 * 60 * 60;
const ACCESS_TOKEN_SECONDS = 60 * 60;
/** Twice the idle limit: an app's registration, renewed as it's used, always outlives its connections. */
const REGISTRATION_SECONDS = 2 * IDLE_DAYS * DAY;
const MAX_NAME = 60;
/** Longer than any token issued here. A longer one isn't looked up. */
const MAX_TOKEN = 200;
const MAX_QUERY = 8192;
/** The same as the web app's limit for this path (src/lib/mcp/forward.ts). */
const MAX_TOKEN_FORM = 16 * 1024;
/** A code, access or refresh token as the library issues it: `<our connection id>:<grant id>:<secret>`. */
const ISSUED = /^([A-Za-z0-9_-]{1,64}):([A-Za-z0-9_-]{16}):[A-Za-z0-9_-]{32}$/;

/** Browser pages that may call /mcp directly. Claude and ChatGPT call from their servers, which send no Origin. */
const ALLOWED_ORIGINS = ["https://claude.ai", "https://chatgpt.com"];
/** Publishers whose apps' identity is also kept in KV for a day, so their outage doesn't sign people out. */
const REMEMBERED_PUBLISHERS = ["claude.ai", "chatgpt.com"];

const PATHS = {
  mcp: "/mcp",
  token: "/oauth/token",
  register: "/oauth/register",
  server: "/.well-known/oauth-authorization-server",
  resource: "/.well-known/oauth-protected-resource/mcp",
} as const;
const OPERATIONS: Record<string, string> = {
  [PATHS.mcp]: "mcp",
  [PATHS.token]: "oauth-token",
  [PATHS.register]: "oauth-register",
  [PATHS.server]: "oauth-metadata",
  [PATHS.resource]: "oauth-metadata",
};

function authorizationServer(runtime: ConnectedAppsRuntime, requestId: string) {
  const db = runtime.env.OPERATIONS_DB as OperationsDatabase;
  return new OAuthAuthorizationServer<ConnectedAppsRuntime["env"]>({
    issuer: runtime.origin,
    resources: [runtime.resource],
    authorizeEndpoint: AUTHORIZE_PATH,
    tokenEndpoint: PATHS.token,
    clientRegistrationEndpoint: PATHS.register,
    scopesSupported: [READ_SCOPE],
    accessTokenTTL: ACCESS_TOKEN_SECONDS,
    refreshTokenTTL: IDLE_DAYS * DAY,
    refreshTokenIdleTTL: IDLE_DAYS * DAY,
    clientRegistrationTTL: REGISTRATION_SECONDS,
    clientIdMetadataDocumentEnabled: true,
    clientIdMetadataDocumentFallback: {
      eligible: (clientId) => REMEMBERED_PUBLISHERS.includes(new URL(clientId).hostname),
    },
    clientRegistrationCallback: async () =>
      (await recordRegistration(db, Date.now()))
        ? undefined
        : { code: "temporarily_unavailable", description: "Too many new apps right now. Try again later.", status: 429 },
    // Every code and refresh token passes here, so a connection that ended can never get another access token.
    tokenExchangeCallback: async ({ grantType, userId, props }) => {
      const live =
        grantType === "authorization_code"
          ? await startConnection(db, props as ApprovedConnection, Date.now())
          : grantType === "refresh_token" && (await recordRefresh(db, userId, Date.now()));
      if (!live) {
        throw new OAuthError("invalid_grant", { description: "This connection has ended. Connect the app again." });
      }
    },
    // The library's default writes a longer warning. The slug says which check failed and carries nothing else.
    onError: ({ code, internal }) => {
      writeOperationalLog({
        requestId,
        operation: "oauth-refused",
        status: "error",
        durationMs: 0,
        errorCode: internal?.reason ?? code,
      });
    },
  });
}

/** The app a token request says it's from, read in the library's own order: header, form, then signed request. */
function namedApp(request: Request, form: FormData): string | null {
  const sent = (name: string) => form.getAll(name).find(Boolean);
  try {
    const basic = /^basic\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "");
    if (basic) {
      return decodeURIComponent(atob(basic[1]).split(":")[0].replace(/\+/g, " "));
    }
    const id = sent("client_id");
    if (id) {
      return String(id);
    }
    const claims = String(sent("client_assertion") ?? "").split(".")[1];
    return claims ? (JSON.parse(atob(claims.replace(/-/g, "+").replace(/_/g, "/"))) as { iss?: string }).iss ?? null : null;
  } catch {
    // Unreadable, so it names no app and the request is refused.
    return null;
  }
}

/**
 * The token endpoint starts from the connection. It checks the form, then the code or token and the app against the
 * stored grant, and only a match goes on to the library, which resolves the app and checks everything else. Otherwise
 * this is the answer: an empty 200 for giving back a token that's already gone (RFC 7009), a refusal for the rest.
 * The keys and hashes are the library's own, which a test pins for this version.
 */
async function checkTokenRequest(request: Request, store: KVNamespace): Promise<Request | Response> {
  const refused = () => Response.json({ error: "invalid_grant", error_description: "Connect the app again." }, { status: 400 });
  const type = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  const body = type === "application/x-www-form-urlencoded" ? await boundedBody(request, MAX_TOKEN_FORM) : null;
  if (!body) {
    return refused();
  }
  const bounded = new Request(request.url, { method: request.method, headers: request.headers, body });
  let form: FormData;
  try {
    form = await bounded.clone().formData();
  } catch {
    return refused();
  }
  // No grant type, or an empty one, means the app is giving a token back.
  const givenBack = !form.get("grant_type");
  const field = givenBack ? "token" : { authorization_code: "code", refresh_token: "refresh_token" }[String(form.get("grant_type"))];
  const credential = field && form.get(field);
  if (!credential) {
    return refused();
  }
  const gone = () => (givenBack ? new Response(null) : refused());
  const issued = ISSUED.exec(String(credential));
  if (!issued) {
    return gone();
  }
  const key = `${issued[1]}:${issued[2]}`;
  const hash = await sha256Hex(String(credential));
  const grant = await store.get<Grant>(`grant:${key}`, "json");
  const hashes = field === "code" ? [grant?.authCodeId] : [grant?.refreshTokenId, grant?.previousRefreshTokenId];
  // Only giving back takes an access token. It has its own key, so it's looked up on its own.
  const live = hashes.includes(hash) ? grant : givenBack && (await store.get<Token>(`token:${key}:${hash}`, "json"))?.grant;
  if (!live) {
    return gone();
  }
  return namedApp(request, form) === live.clientId ? bounded : refused();
}

/** The headers the library puts on its own answers, so an app running in a browser can read ours too. */
function readableByApp(response: Response, request: Request): Response {
  const origin = request.headers.get("origin");
  if (origin) {
    response.headers.set("access-control-allow-origin", origin);
    response.headers.set("access-control-allow-methods", "*");
    response.headers.set("access-control-allow-headers", "Authorization, *");
    response.headers.set("access-control-max-age", "86400");
    response.headers.set("access-control-expose-headers", "WWW-Authenticate, Retry-After");
    response.headers.set("vary", "Origin");
  }
  return response;
}

/**
 * Serves what apps call without a Useful Brain session: discovery, registration, tokens and /mcp. Returns null for any
 * other path. While connected apps are off, or can't run here, every one of these paths answers 404.
 */
export async function handleConnectedAppsProtocol(input: {
  request: Request;
  path: string;
  runtime: ConnectedAppsRuntime | null;
  requestId: string;
  started: number;
}): Promise<Response | null> {
  const { path, runtime, requestId, started } = input;
  const operation = OPERATIONS[path];
  if (!operation) {
    return null;
  }
  const done = (response: Response): Response => {
    writeOperationalLog({ requestId, operation, status: response.ok ? "ok" : "error", durationMs: Date.now() - started });
    const out = new Response(response.body, response);
    out.headers.set("cache-control", "no-store");
    return out;
  };
  const db = runtime?.env.OPERATIONS_DB as OperationsDatabase;
  if (!runtime || !(await connectedAppsOn(db))) {
    return done(new Response(null, { status: 404 }));
  }
  // The configured origin, never the caller's Host: it names the issuer and the audience.
  const request = new Request(`${runtime.origin}${path}`, input.request);
  const server = authorizationServer(runtime, requestId);
  const ctx = {} as ExecutionContext;
  if (path !== PATHS.mcp && path !== PATHS.resource) {
    const next = path === PATHS.token && request.method === "POST" ? await checkTokenRequest(request, runtime.env.OAUTH_KV) : request;
    return done(
      next instanceof Response
        ? readableByApp(next, request)
        : await withLibraryWarnings(requestId, () => server.fetch(next, runtime.env, ctx)),
    );
  }
  const origin = request.headers.get("origin");
  if (path === PATHS.mcp && origin && origin !== runtime.origin && !ALLOWED_ORIGINS.includes(origin)) {
    return done(new Response(null, { status: 403 }));
  }
  // The library answers 503 for anything thrown here and says nothing about it, so the failure is logged first.
  const personBehind = async (connectionId: string) => {
    try {
      return await loadConnectedPerson(db, connectionId);
    } catch (error) {
      writeOperationalLog({
        requestId,
        operation: "mcp-person",
        status: "error",
        durationMs: Date.now() - started,
        errorCode: "CONNECTION_LOOKUP_FAILED",
      });
      throw error;
    }
  };
  const resource = new OAuthResourceServer<ConnectedAppsRuntime["env"], DirectoryRecord>({
    resourceMetadata: { resource: runtime.resource, authorization_servers: [runtime.origin] },
    requiredScopes: [READ_SCOPE],
    validateToken: (env) => async (audience, token) => {
      const valid = token.length <= MAX_TOKEN ? await server.validateToken(audience, token, env) : null;
      // The token only names a connection. Whether it's still on, and who it is today, comes from D1 on every request.
      const person = valid && (await personBehind(valid.userId));
      return person ? { ...valid, props: person } : null;
    },
    handler: {
      fetch: (inner, env, context) =>
        context.auth.scope.includes(READ_SCOPE)
          ? handleMcp(inner as unknown as Request, {
              origin: runtime.origin,
              operations: db,
              corpus: env.CORPUS_DB,
              connectionId: context.auth.userId!,
              person: context.props,
            })
          : insufficientScope(context.auth, [READ_SCOPE]),
    },
  });
  return done(await resource.fetch(request, runtime.env, ctx));
}

/** An app's own name for itself: untrusted, so no invisible or line-breaking characters, and short. */
function cleanName(raw: string): string {
  return raw.replace(/[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}]+/gu, " ").trim().slice(0, MAX_NAME) || "An app with no name";
}

/** Reads the request an app sent the person with. Checked again in full on the answer, so the page can't change it. */
async function readRequest(runtime: ConnectedAppsRuntime, query: string, requestId: string) {
  if (query.length > MAX_QUERY) {
    throw new WorkerValidationError();
  }
  const oauth = authorizationServer(runtime, requestId).getOAuthApi(runtime.env);
  let request: AuthRequest;
  try {
    request = await withLibraryWarnings(requestId, () =>
      oauth.parseAuthRequest(new Request(`${runtime.origin}${AUTHORIZE_PATH}?${query}`)),
    );
    // The library lets an app with a secret skip PKCE, so it's required here.
    if (!request.codeChallenge || request.codeChallengeMethod !== "S256") {
      throw new WorkerValidationError();
    }
    const about = await withLibraryWarnings(requestId, () => oauth.describeConsent(request));
    // The web, or this computer. No app-specific address, whose host would tell the person nothing.
    if (!about.redirectIsLoopback && new URL(request.redirectUri).protocol !== "https:") {
      throw new WorkerValidationError();
    }
    return { oauth, request, about };
  } catch (error) {
    // Always answered on our own page. Sending a bad request back to the app by itself would make this an open redirect.
    if (error instanceof AuthorizationError || error instanceof CimdFetchError) {
      throw new WorkerValidationError();
    }
    throw error;
  }
}

export async function describeConnectRequest(
  runtime: ConnectedAppsRuntime,
  person: DirectoryRecord,
  query: string,
  requestId: string,
): Promise<ConnectRequest> {
  const { about } = await readRequest(runtime, query, requestId);
  return {
    accountId: person.id,
    account: person.subject,
    name: cleanName(about.clientName),
    publisher: about.clientDomain ?? null,
    redirectHost: about.redirectHost,
    local: about.redirectIsLoopback,
  };
}

/** The person's answer. Either way it ends at the redirect address the app registered. */
export async function decideConnectRequest(
  runtime: ConnectedAppsRuntime,
  person: DirectoryRecord,
  /** `approvedAt`: when the request came in, before its session was read, so anything that ended the session is later. */
  input: { query: string; approve: boolean; approvedAt: number },
  requestId: string,
): Promise<ConnectDecision> {
  const { oauth, request, about } = await readRequest(runtime, input.query, requestId);
  if (!input.approve) {
    return { redirectTo: authorizationErrorRedirect(request, "access_denied") };
  }
  const approved: ApprovedConnection = {
    connectionId: newBoundedId("cn"),
    principalId: person.id,
    clientId: request.clientId,
    clientName: cleanName(about.clientName),
    redirectHost: about.redirectHost,
    approvedAt: input.approvedAt,
    replacesEarlier: !about.redirectIsLoopback,
  };
  const authorization = {
    request,
    // Tokens carry this id in the clear, so it names the connection and never the person.
    userId: approved.connectionId,
    metadata: {},
    // What the page said, whatever the app asked for.
    scope: [READ_SCOPE],
    props: approved,
    // Earlier connections end in D1 (startConnection), once this one is really used.
    revokeExistingGrants: false,
  };
  return withLibraryWarnings(requestId, () => oauth.completeAuthorization(authorization));
}
