import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/shared/api/client";
import { getToken } from "@/shared/auth/session";

vi.mock("@/shared/auth/session", () => ({
  getToken: vi.fn(async () => "unit-token"),
}));

type FetchCall = {
  url: string;
  method: string;
  headers: Headers;
};

function jsonResponse(
  body: unknown,
  init: { status?: number; etag?: string } = {},
) {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (init.etag) headers.set("ETag", init.etag);
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(getToken).mockReset();
  vi.mocked(getToken).mockResolvedValue("unit-token");
});

describe("PR3: клиент ETag записи", () => {
  it("insertRecord не шлёт If-Match", async () => {
    const calls: FetchCall[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({
          url: String(input),
          method: (init?.method ?? "GET").toUpperCase(),
          headers: new Headers(init?.headers),
        });
        return jsonResponse(
          { code: "N1", name: "новая" },
          { status: 201, etag: '"rec-new"' },
        );
      }),
    );

    await api.insertRecord(
      "countries",
      { code: "N1", name: "новая" },
      "insert",
      undefined,
      { etag: '"dict-7"', recordEtag: '"rec-3"' },
    );

    const post = calls.find((call) => call.method === "POST");
    expect(post?.headers.get("If-Match")).toBeNull();
  });

  it("после lookup сохраняет схему с ETag снимка, а не записи", async () => {
    const calls: FetchCall[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        calls.push({ url, method, headers: new Headers(init?.headers) });
        if (method === "GET" && url === "/api/v1/dictionaries/countries") {
          return jsonResponse({ name: "countries" }, { etag: '"dict-7"' });
        }
        if (url.includes("/records/lookup")) {
          return jsonResponse({ code: "A", name: "one" }, { etag: '"rec-3"' });
        }
        if (method === "PUT" && url.endsWith("/schema")) {
          return jsonResponse({ name: "countries" }, { etag: '"dict-8"' });
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const dictionary = await api.getDictionarySnapshot("countries");
    await api.getDictionary("countries");
    const lookup = await fetch(
      "/api/v1/dictionaries/countries/records/lookup?code=A",
    );
    expect(lookup.headers.get("ETag")).toBe('"rec-3"');

    await api.updateSchema(
      "countries",
      {
        fields: [],
        comment: "schema",
      },
      { etag: dictionary.etag },
    );

    const schemaCall = calls.find(
      (call) => call.method === "PUT" && call.url.endsWith("/schema"),
    );
    expect(schemaCall?.headers.get("If-Match")).toBe('"dict-7"');
    expect(schemaCall?.headers.get("If-Match")).not.toBe('"rec-3"');
  });

  it("updateRecord шлёт ETag записи", async () => {
    const calls: FetchCall[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({
          url: String(input),
          method: (init?.method ?? "GET").toUpperCase(),
          headers: new Headers(init?.headers),
        });
        return jsonResponse({ code: "A", name: "two" }, { etag: '"rec-4"' });
      }),
    );

    await api.updateRecord(
      "countries",
      { code: "A", name: "two" },
      "update",
      undefined,
      { etag: '"dict-7"', recordEtag: '"rec-3"' },
    );

    const put = calls.find((call) => call.method === "PUT");
    expect(put?.headers.get("If-Match")).toBe('"rec-3"');
  });
});
