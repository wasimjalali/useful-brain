export type IdentityMode = "access" | "loopback" | "session" | "disabled";
export type RuntimeEnv = "development" | "staging" | "production";

export class IdentityConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IdentityConfigError";
  }
}

export function parseIdentityMode(raw: string | undefined): IdentityMode {
  const value = raw?.trim();
  if (value === "access" || value === "loopback" || value === "session" || value === "disabled") {
    return value;
  }
  throw new IdentityConfigError("IDENTITY_MODE must be access, loopback, session or disabled");
}

export function parseRuntimeEnv(raw: string | undefined): RuntimeEnv {
  const value = raw?.trim();
  if (value === "development" || value === "staging" || value === "production") {
    return value;
  }
  throw new IdentityConfigError("RUNTIME_ENV must be development, staging or production");
}

export function assertIdentityConfiguration(config: {
  runtimeEnv: RuntimeEnv;
  identityMode: IdentityMode;
  wranglerAccessDevConfigured: boolean;
  loopbackRuntimeConfigured: boolean;
}): void {
  // Staging and a company's own install: both are deployed, so neither may ever trust whoever calls it. "disabled" is
  // for a Worker with no signed-in routes (Ingestion): authenticateWorkerRequest refuses every request in that mode.
  if (config.runtimeEnv !== "development") {
    if (config.wranglerAccessDevConfigured) {
      throw new IdentityConfigError(`${config.runtimeEnv} must not configure Wrangler access.dev`);
    }
    if (config.loopbackRuntimeConfigured) {
      throw new IdentityConfigError(`${config.runtimeEnv} must not enable the loopback runtime signal`);
    }
    if (config.identityMode === "loopback") {
      throw new IdentityConfigError(`loopback identity is not allowed on ${config.runtimeEnv}`);
    }
  }

  if (config.identityMode === "access" && config.wranglerAccessDevConfigured) {
    throw new IdentityConfigError("Access mode cannot combine with Wrangler access.dev");
  }
  if (config.identityMode === "access" && config.loopbackRuntimeConfigured) {
    throw new IdentityConfigError("Access mode cannot combine with the loopback runtime signal");
  }
  if (config.identityMode === "session" && config.wranglerAccessDevConfigured) {
    throw new IdentityConfigError("session mode cannot combine with Wrangler access.dev");
  }
  if (config.identityMode === "session" && config.loopbackRuntimeConfigured) {
    throw new IdentityConfigError("session mode cannot combine with the loopback runtime signal");
  }

  if (config.identityMode === "loopback" && !config.loopbackRuntimeConfigured) {
    throw new IdentityConfigError("loopback identity requires the trusted local LOOPBACK_RUNTIME signal");
  }
}
