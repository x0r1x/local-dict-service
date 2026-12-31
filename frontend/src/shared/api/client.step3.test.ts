import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/shared/api/client";
import { getToken } from "@/shared/auth/session";

vi.mock("@/shared/auth/session", () => ({
  getToken: vi.fn(async () => "unit-token"),
}));

const NETWORK_MESSAGE = "Сервис недоступен. Повторите попытку позже.";
const SESSION_MESSAGE = "Сессия истекла. Войдите снова.";
const STALE_MESSAGE =
  "Данные устарели: справочник уже изменён. Обновите страницу и повторите действие.";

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

function csvFile() {
  return new File(["code,name\nA-1,One\n"], "rows.csv", { type: "text/csv" });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(getToken).mockReset();
  vi.mocked(getToken).mockResolvedValue("unit-token");
});

describe("клиент шага 3: сеть и ETag импорта", () => {
  it("даёт одно сетевое сообщение на предпросмотре, проверке и commit импорта", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    const file = csvFile();

    await expect(api.previewImport("countries", file)).rejects.toThrow(
      NETWORK_MESSAGE,
    );
    await expect(
      api.validateImport("countries", file, { code: "code" }, "append"),
    ).rejects.toThrow(NETWORK_MESSAGE);
    await expect(
      api.commitImport("countries", file, { code: "code" }, "append", "импорт"),
    ).rejects.toThrow(NETWORK_MESSAGE);
  });

  it("сохраняет то же сетевое сообщение на экспорте", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );

    await expect(api.exportRecords("countries", "csv")).rejects.toThrow(
      NETWORK_MESSAGE,
    );
  });

  it("не подменяет ошибку сессии сетевым текстом на экспорте", async () => {
    vi.mocked(getToken).mockRejectedValue(new Error(SESSION_MESSAGE));
    const fetchMock = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.exportRecords("countries", "csv")).rejects.toThrow(
      SESSION_MESSAGE,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("после 412 на import/commit перечитывает справочник и обновляет ETag", async () => {
    const name = "step3_etag";
    const calls: FetchCall[] = [];
    let dictionaryReads = 0;
    let commitSeen = false;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        const headers = new Headers(init?.headers);
        calls.push({ url, method, headers });

        if (url.includes("/import/commit") && method === "POST") {
          commitSeen = true;
          return jsonResponse({ detail: STALE_MESSAGE }, { status: 412 });
        }

        if (method === "GET" && url === `/api/v1/dictionaries/${name}`) {
          dictionaryReads += 1;
          return jsonResponse(
            {
              name,
              title: "ETag",
              description: "",
              fields: [],
            },
            { etag: commitSeen ? '"etag-new"' : '"etag-old"' },
          );
        }

        if (url.endsWith("/schema") && method === "PUT") {
          return jsonResponse(
            {
              name,
              title: "ETag",
              description: "",
              fields: [],
            },
            { etag: '"etag-saved"' },
          );
        }

        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const opened = await api.getDictionarySnapshot(name);
    expect(dictionaryReads).toBe(1);

    await expect(
      api.commitImport(
        name,
        csvFile(),
        { code: "code" },
        "append",
        "импорт",
        undefined,
        { etag: opened.etag },
      ),
    ).rejects.toThrow(STALE_MESSAGE);

    expect(dictionaryReads).toBeGreaterThan(1);

    const refreshed = await api.getDictionarySnapshot(name);
    await api.updateSchema(
      name,
      {
        fields: [],
        comment: "после 412",
      },
      { etag: refreshed.etag },
    );

    const schemaCall = calls.find(
      (call) => call.method === "PUT" && call.url.endsWith("/schema"),
    );
    expect(schemaCall, "сохранение схемы после 412").toBeTruthy();
    expect(schemaCall?.headers.get("If-Match")).toBe('"etag-new"');
  });
});
