import { describe, expect, it } from "vitest";

import {
  IdentityConfigError,
  assertIdentityConfiguration,
  parseIdentityMode,
} from "./identity-mode";

describe("identity modes", () => {
  it("parses the four mutually exclusive modes", () => {
    expect(parseIdentityMode("access")).toBe("access");
    expect(parseIdentityMode("loopback")).toBe("loopback");
    expect(parseIdentityMode("session")).toBe("session");
    expect(parseIdentityMode("disabled")).toBe("disabled");
    expect(() => parseIdentityMode("asserted")).toThrow(IdentityConfigError);
  });

  it("allows loopback only in development, with the trusted runtime signal", () => {
    expect(() =>
      assertIdentityConfiguration({
        runtimeEnv: "development",
        identityMode: "loopback",
        wranglerAccessDevConfigured: false,
        loopbackRuntimeConfigured: true,
      }),
    ).not.toThrow();
    expect(() =>
      assertIdentityConfiguration({
        runtimeEnv: "development",
        identityMode: "loopback",
        wranglerAccessDevConfigured: false,
        loopbackRuntimeConfigured: false,
      }),
    ).toThrow(/LOOPBACK_RUNTIME/);
    expect(() =>
      assertIdentityConfiguration({
        runtimeEnv: "staging",
        identityMode: "loopback",
        wranglerAccessDevConfigured: false,
        loopbackRuntimeConfigured: true,
      }),
    ).toThrow(/loopback runtime/);
    expect(() =>
      assertIdentityConfiguration({
        runtimeEnv: "staging",
        identityMode: "loopback",
        wranglerAccessDevConfigured: false,
        loopbackRuntimeConfigured: false,
      }),
    ).toThrow(/not allowed on staging/);
    expect(() =>
      assertIdentityConfiguration({
        runtimeEnv: "production",
        identityMode: "loopback",
        wranglerAccessDevConfigured: false,
        loopbackRuntimeConfigured: true,
      }),
    ).toThrow(/loopback runtime/);
    expect(() =>
      assertIdentityConfiguration({
        runtimeEnv: "production",
        identityMode: "loopback",
        wranglerAccessDevConfigured: false,
        loopbackRuntimeConfigured: false,
      }),
    ).toThrow(/not allowed on production/);
  });

  it("allows staging and production disabled identity without loopback or Access secrets", () => {
    expect(() =>
      assertIdentityConfiguration({
        runtimeEnv: "staging",
        identityMode: "disabled",
        wranglerAccessDevConfigured: false,
        loopbackRuntimeConfigured: false,
      }),
    ).not.toThrow();
    expect(() =>
      assertIdentityConfiguration({
        runtimeEnv: "staging",
        identityMode: "disabled",
        wranglerAccessDevConfigured: false,
        loopbackRuntimeConfigured: true,
      }),
    ).toThrow(/loopback runtime/);
    expect(() =>
      assertIdentityConfiguration({
        runtimeEnv: "production",
        identityMode: "disabled",
        wranglerAccessDevConfigured: false,
        loopbackRuntimeConfigured: false,
      }),
    ).not.toThrow();
    expect(() =>
      assertIdentityConfiguration({
        runtimeEnv: "production",
        identityMode: "disabled",
        wranglerAccessDevConfigured: false,
        loopbackRuntimeConfigured: true,
      }),
    ).toThrow(/loopback runtime/);
  });

  it("allows session identity on staging and production without loopback", () => {
    expect(() =>
      assertIdentityConfiguration({
        runtimeEnv: "staging",
        identityMode: "session",
        wranglerAccessDevConfigured: false,
        loopbackRuntimeConfigured: false,
      }),
    ).not.toThrow();
    expect(() =>
      assertIdentityConfiguration({
        runtimeEnv: "production",
        identityMode: "session",
        wranglerAccessDevConfigured: false,
        loopbackRuntimeConfigured: false,
      }),
    ).not.toThrow();
    expect(() =>
      assertIdentityConfiguration({
        runtimeEnv: "staging",
        identityMode: "session",
        wranglerAccessDevConfigured: false,
        loopbackRuntimeConfigured: true,
      }),
    ).toThrow(/loopback runtime signal/);
  });

  it("fails staging and production when Wrangler access.dev or loopback runtime is configured", () => {
    expect(() =>
      assertIdentityConfiguration({
        runtimeEnv: "staging",
        identityMode: "access",
        wranglerAccessDevConfigured: true,
        loopbackRuntimeConfigured: false,
      }),
    ).toThrow(/access.dev/);
    expect(() =>
      assertIdentityConfiguration({
        runtimeEnv: "production",
        identityMode: "access",
        wranglerAccessDevConfigured: false,
        loopbackRuntimeConfigured: true,
      }),
    ).toThrow(/loopback runtime signal/);
  });
});
