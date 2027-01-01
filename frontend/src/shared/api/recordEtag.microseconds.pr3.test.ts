import { readFileSync } from "node:fs";
import path from "node:path";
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

describe("PR3: ключ записи с микросекундами и If-Match", () => {
  it("updateRecord без ETag записи не шлёт PUT", async () => {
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

    await expect(
      api.updateRecord(
        "countries",
        { code: "A", name: "two" },
        "update",
        undefined,
        { etag: '"dict-7"' },
      ),
    ).rejects.toThrow();

    expect(calls.filter((call) => call.method === "PUT")).toEqual([]);
  });

  it("deleteRecord без ETag записи не шлёт DELETE", async () => {
    const calls: FetchCall[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({
          url: String(input),
          method: (init?.method ?? "GET").toUpperCase(),
          headers: new Headers(init?.headers),
        });
        return new Response(null, { status: 204 });
      }),
    );

    await expect(
      api.deleteRecord("countries", { code: "A" }, "delete", undefined, {
        etag: '"dict-7"',
      }),
    ).rejects.toThrow();

    expect(calls.filter((call) => call.method === "DELETE")).toEqual([]);
  });

  it("RecordsPanel берёт канонический ключ из ответа backend и не режет микросекунды через Date", () => {
    const source = readFileSync(
      path.resolve(
        import.meta.dirname,
        "../../features/records/RecordsPanel.tsx",
      ),
      "utf8",
    );
    expect(source).toMatch(/record_keys/);
    expect(source).not.toMatch(/function canonMoment/);
    expect(source).not.toMatch(/toISOString\(/);
    expect(source).not.toMatch(/new Date\(/);
  });
});
