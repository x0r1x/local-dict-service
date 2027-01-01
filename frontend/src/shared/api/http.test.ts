import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { http } from "@/shared/api/http";

vi.mock("@/shared/auth/session", () => ({
  getToken: vi.fn(async () => "http-token"),
}));

const frontendRoot = path.resolve(import.meta.dirname, "../../..");
const srcRoot = path.join(frontendRoot, "src");
const NETWORK_MESSAGE = "Сервис недоступен. Повторите попытку позже.";

function walkSourceFiles(directory: string): string[] {
  const entries = readdirSync(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkSourceFiles(fullPath));
      continue;
    }
    if (
      /\.(ts|tsx)$/.test(entry.name) &&
      !/\.test\.(ts|tsx)$/.test(entry.name)
    ) {
      files.push(fullPath);
    }
  }
  return files;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("http.ts", () => {
  it("не оставляет прямого fetch в frontend/src кроме реализации http.ts", () => {
    const leftovers: string[] = [];
    for (const filePath of walkSourceFiles(srcRoot)) {
      const relative = path
        .relative(srcRoot, filePath)
        .split(path.sep)
        .join("/");
      if (relative === "shared/api/http.ts") continue;
      const source = readFileSync(filePath, "utf8");
      if (/\bfetch\s*\(/.test(source)) {
        leftovers.push(relative);
      }
    }
    expect(leftovers).toEqual([]);
    const httpSource = readFileSync(
      path.join(srcRoot, "shared/api/http.ts"),
      "utf8",
    );
    expect(httpSource).toMatch(/\bfetch\s*\(/);
  });

  it("кладёт Bearer-токен и возвращает Response", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await http("/api/v1/dictionaries");
    expect(response).toBeInstanceOf(Response);
    expect(response.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = fetchMock.mock.calls[0] as unknown as [
      RequestInfo | URL,
      RequestInit | undefined,
    ];
    const headers = new Headers(call[1]?.headers);
    expect(headers.get("Authorization")).toBe("Bearer http-token");
  });

  it("переводит отказ сети в одно сообщение недоступности", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );

    await expect(http("/api/v1/me")).rejects.toThrow(NETWORK_MESSAGE);
  });

  it("пробрасывает AbortError и не маскирует отмену запроса", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("Aborted", "AbortError");
      }),
    );

    await expect(
      http("/api/v1/dictionaries/countries/records"),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
