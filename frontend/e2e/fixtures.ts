import { test as base, expect } from "@playwright/test";

async function adminToken() {
  const body = new URLSearchParams({
    grant_type: "password",
    client_id: "dict-e2e",
    client_secret: "dict-e2e-secret",
    username: "admin",
    password: "admin",
  });
  const response = await fetch(
    "http://localhost:8081/realms/dictionaries/protocol/openid-connect/token",
    { method: "POST", body },
  );
  const payload = (await response.json()) as { access_token: string };
  return payload.access_token;
}

export const test = base.extend({
  page: async ({ page, baseURL }, use) => {
    await use(page);
    const token = await adminToken();
    const origin = baseURL || "http://localhost:8080";
    const list = await fetch(`${origin}/api/v1/dictionaries`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const items = (await list.json()) as { name: string }[];
    for (const item of items) {
      if (!item.name.startsWith("ui_") && item.name !== "forbidden_dict")
        continue;
      const current = await fetch(
        `${origin}/api/v1/dictionaries/${item.name}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      const etag = current.headers.get("ETag");
      await fetch(`${origin}/api/v1/dictionaries/${item.name}`, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`,
          ...(etag ? { "If-Match": etag } : {}),
        },
      });
    }
  },
});

export { expect };
export type { Page } from "@playwright/test";
