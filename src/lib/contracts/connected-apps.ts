/** The `connector_states` row that turns Claude and ChatGPT access on or off for the workspace. */
export const CONNECTED_APPS_ID = "connected-apps";
/** Its name in Settings and in Activity. */
export const CONNECTED_APPS_NAME = "Claude and ChatGPT";

/** The page an app sends people to, to sign in and approve it (src/app/oauth/authorize/page.tsx). */
export const AUTHORIZE_PATH = "/oauth/authorize";

/** One app a person connected, as they see it in Settings. */
export type ConnectedApp = {
  id: string;
  /** The name the app gave itself, cleaned but never verified. */
  name: string;
  /** The host the person was sent back to. */
  host: string;
  connectedAt: number;
  /** The last time the app looked something up or renewed its sign-in. */
  lastUsedAt: number;
};

/** Brain `GET /connected-apps`: what Settings shows a person of their own, read when it opens. */
export type ConnectedAppsResponse = {
  /** Null while an admin has it off, or where it can't run (the demo, loopback). */
  access: { url: string; apps: ConnectedApp[] } | null;
  /** How many of their own questions they asked today, and the most they can. Null where no limit holds (the demo, loopback). */
  questions: { asked: number; limit: number } | null;
};

/** What the consent page shows before anyone approves. */
export type ConnectRequest = {
  /** The signed-in account it would connect. Sent back with the answer, so the account shown is the one connected. */
  accountId: string;
  account: string;
  name: string;
  /** The web domain that publishes the app's identity. Null when the app only registered itself. */
  publisher: string | null;
  redirectHost: string;
  /** The app runs on the person's own computer (localhost), where any program can listen. */
  local: boolean;
};

export type ConnectDecision = { redirectTo: string };
