import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const keycloakState = vi.hoisted(() => ({
  configs: [] as unknown[],
}));

vi.mock("keycloak-js", () => ({
  default: class MockKeycloak {
    token = "session-token";
    constructor(config: unknown) {
      keycloakState.configs.push(config);
    }
    init = vi.fn(async () => true);
    updateToken = vi.fn(async () => true);
    login = vi.fn(async () => undefined);
    logout = vi.fn(async () => undefined);
    createLogoutUrl = vi.fn(() => "http://keycloak.example/logout");
  },
}));

const NETWORK_MESSAGE = "Сервис недоступен. Повторите попытку позже.";

const validConfig = {
  keycloak_url: "http://keycloak.example",
  realm: "dicts",
  client_id: "dict-ui",
  business_timezone: "Europe/Moscow",
  environment: "stand",
  version: "1.0.0",
  build: "test",
};

const rejectedConfig = {
  keycloak_url: "http://127.0.0.1:1",
  realm: "hacked",
  client_id: "hacked",
  business_timezone: "UTC",
  environment: "hacked",
  version: "0",
  build: "0",
};

beforeEach(() => {
  keycloakState.configs = [];
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function loadSession() {
  return import("@/shared/auth/session");
}

describe("session шага 3: /config и /me", () => {
  it("не разбирает /config с ok: false как конфиг и не создаёт Keycloak", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/v1/config")) {
          return new Response(JSON.stringify(rejectedConfig), {
            status: 503,
            headers: { "Content-Type": "application/json" },
          });
        }
        throw new Error(`unexpected fetch ${url}`);
      }),
    );

    const session = await loadSession();
    await expect(session.initAuth()).rejects.toThrow();
    expect(session.getPublicConfig()).toBeNull();
    expect(session.getBusinessTimezone()).toBe("Europe/Moscow");
    expect(keycloakState.configs).toEqual([]);
  });

  it("по-прежнему читает успешный /config без токена до входа", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/v1/config")) {
          return new Response(JSON.stringify(validConfig), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        throw new Error(`unexpected fetch ${url}`);
      }),
    );

    const session = await loadSession();
    await session.initAuth();
    expect(session.getPublicConfig()).toEqual(validConfig);
    expect(session.getBusinessTimezone()).toBe("Europe/Moscow");
    expect(keycloakState.configs).toEqual([
      {
        url: validConfig.keycloak_url,
        realm: validConfig.realm,
        clientId: validConfig.client_id,
      },
    ]);
  });

  it("даёт одно сетевое сообщение на обрыве /config", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );

    const session = await loadSession();
    await expect(session.initAuth()).rejects.toThrow(NETWORK_MESSAGE);
    expect(session.getPublicConfig()).toBeNull();
  });

  it("даёт одно сетевое сообщение на обрыве /me", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/v1/config")) {
          return new Response(JSON.stringify(validConfig), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/api/v1/me")) {
          throw new TypeError("Failed to fetch");
        }
        throw new Error(`unexpected fetch ${url}`);
      }),
    );

    const session = await loadSession();
    await session.initAuth();
    await expect(session.loadMe()).rejects.toThrow(NETWORK_MESSAGE);
  });
});
