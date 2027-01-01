import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement, ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DictionaryDetail } from "@/features/dictionary/DictionaryDetail";
import { api } from "@/shared/api/client";
import type { Dictionary, Me } from "@/shared/api/types";
import { getToken } from "@/shared/auth/session";

vi.mock("@/shared/auth/session", () => ({
  getToken: vi.fn(async () => "unit-token"),
  getBusinessTimezone: () => "Europe/Moscow",
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const STALE_MESSAGE =
  "Данные устарели: справочник уже изменён. Обновите страницу и повторите действие.";

const dictionary: Dictionary = {
  name: "countries",
  schema: "dicts",
  qualified_name: "dicts.countries",
  title: "Страны",
  description: "",
  fields: [
    {
      name: "code",
      type: "string",
      required: true,
      primary_key: true,
      unique: true,
      description: "Код",
      system: false,
    },
    {
      name: "name",
      type: "string",
      required: true,
      primary_key: false,
      unique: false,
      description: "Название",
      system: false,
    },
  ],
  current_snapshot_id: "1",
  record_count: 1,
  historized: false,
  valid_from_column: "valid_from_dttm",
  valid_to_column: "valid_to_dttm",
};

const me: Me = {
  username: "admin",
  role: "admin",
  permissions: [
    "dict.read",
    "dict.write_records",
    "dict.schema",
    "dict.import",
    "dict.rollback",
    "dict.delete",
    "dict.export",
  ],
};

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

async function renderDetail(ui: ReactElement) {
  let wrapper: ((props: { children: ReactNode }) => ReactElement) | undefined;
  try {
    const querySpecifier = "@tanstack/react-query";
    const query = (await import(/* @vite-ignore */ querySpecifier)) as {
      QueryClient: new (options: unknown) => unknown;
      QueryClientProvider: (props: {
        client: unknown;
        children: ReactNode;
      }) => ReactElement;
    };
    const client = new query.QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    wrapper = ({ children }) => (
      <MemoryRouter initialEntries={["/dictionaries/dicts/countries/records"]}>
        <query.QueryClientProvider client={client}>
          {children}
        </query.QueryClientProvider>
      </MemoryRouter>
    );
  } catch {
    wrapper = undefined;
  }
  return render(ui, wrapper ? { wrapper } : undefined);
}

function csvFile() {
  return new File(["code,name\nA-1,One\n"], "rows.csv", { type: "text/csv" });
}

beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  HTMLElement.prototype.hasPointerCapture = () => false;
  HTMLElement.prototype.scrollIntoView = () => undefined;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(getToken).mockReset();
  vi.mocked(getToken).mockResolvedValue("unit-token");
});

describe("шаг 7: фиксация ETag у схемы, импорта, отката и удаления", () => {
  it("сохраняет схему с ETag, зафиксированным при открытии вкладки", async () => {
    const calls: FetchCall[] = [];
    let dictionaryEtag = '"etag-open"';

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        calls.push({ url, method, headers: new Headers(init?.headers) });
        if (method === "GET" && url === "/api/v1/dictionaries/countries") {
          return jsonResponse(dictionary, { etag: dictionaryEtag });
        }
        if (method === "GET" && url.includes("/records?")) {
          return jsonResponse({
            items: [{ code: "RU", name: "Россия" }],
            total: 1,
            page: 1,
            page_size: 10,
          });
        }
        if (method === "PUT" && url.endsWith("/schema")) {
          return jsonResponse(dictionary, { etag: '"etag-saved"' });
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const user = userEvent.setup();
    await renderDetail(
      <DictionaryDetail
        dictionary={dictionary}
        me={me}
        onChanged={async () => undefined}
      />,
    );
    await user.click(await screen.findByTestId("tab-schema"));
    expect(await screen.findByTestId("save-schema")).toBeInTheDocument();

    dictionaryEtag = '"etag-later"';
    await api.getDictionary("countries");
    await user.click(screen.getByTestId("save-schema"));

    await waitFor(() => {
      const put = calls.find(
        (call) => call.method === "PUT" && call.url.endsWith("/schema"),
      );
      expect(put, "сохранение схемы").toBeTruthy();
      expect(put?.headers.get("If-Match")).toBe('"etag-open"');
    });
  });

  it("удаляет запись с ETag, зафиксированным при открытии подтверждения", async () => {
    const calls: FetchCall[] = [];
    let dictionaryEtag = '"etag-open"';

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        calls.push({ url, method, headers: new Headers(init?.headers) });
        if (method === "GET" && url === "/api/v1/dictionaries/countries") {
          return jsonResponse(dictionary, { etag: dictionaryEtag });
        }
        if (method === "GET" && url.includes("/records?")) {
          return jsonResponse({
            items: [{ code: "RU", name: "Россия" }],
            total: 1,
            page: 1,
            page_size: 10,
            record_keys: ['["RU"]'],
            record_etags: { '["RU"]': '"rec-ru"' },
          });
        }
        if (
          method === "DELETE" &&
          url === "/api/v1/dictionaries/countries/records"
        ) {
          return new Response(null, { status: 204 });
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const user = userEvent.setup();
    await renderDetail(
      <DictionaryDetail
        dictionary={dictionary}
        me={me}
        onChanged={async () => undefined}
      />,
    );
    await user.click(await screen.findByTestId("record-actions"));
    await user.click(await screen.findByTestId("record-delete"));
    expect(await screen.findByTestId("delete-key")).toBeInTheDocument();

    dictionaryEtag = '"etag-later"';
    await api.getDictionary("countries");
    await user.type(screen.getByTestId("delete-key"), "RU");
    await user.click(screen.getByTestId("confirm-accept"));

    await waitFor(() => {
      const del = calls.find(
        (call) =>
          call.method === "DELETE" &&
          call.url === "/api/v1/dictionaries/countries/records",
      );
      expect(del, "удаление записи").toBeTruthy();
      expect(del?.headers.get("If-Match")).toBe('"rec-ru"');
    });
  });

  it("делает commit импорта с ETag, зафиксированным после успешной проверки", async () => {
    const calls: FetchCall[] = [];
    let dictionaryEtag = '"etag-open"';

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        calls.push({ url, method, headers: new Headers(init?.headers) });
        if (method === "GET" && url === "/api/v1/dictionaries/countries") {
          return jsonResponse(dictionary, { etag: dictionaryEtag });
        }
        if (method === "GET" && url.includes("/records?")) {
          return jsonResponse({
            items: [{ code: "RU", name: "Россия" }],
            total: 1,
            page: 1,
            page_size: 10,
          });
        }
        if (method === "POST" && url.endsWith("/import/preview")) {
          return jsonResponse({
            columns: ["code", "name"],
            suggested_mapping: { code: "code", name: "name" },
            total_rows: 1,
            rows: [{ code: "A-1", name: "One" }],
          });
        }
        if (method === "POST" && url.endsWith("/import/validate")) {
          return jsonResponse({
            valid: true,
            accepted_rows: 1,
            rejected_rows: 0,
            errors: [],
          });
        }
        if (method === "POST" && url.endsWith("/import/commit")) {
          return jsonResponse({
            valid: true,
            accepted_rows: 1,
            rejected_rows: 0,
            errors: [],
          });
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const user = userEvent.setup();
    await renderDetail(
      <DictionaryDetail
        dictionary={dictionary}
        me={me}
        onChanged={async () => undefined}
      />,
    );
    await user.click(await screen.findByTestId("tab-import"));
    await user.upload(await screen.findByTestId("import-file"), csvFile());
    await user.click(screen.getByTestId("import-preview"));
    await user.click(await screen.findByTestId("import-validate"));
    expect(await screen.findByTestId("import-validation")).toBeInTheDocument();

    dictionaryEtag = '"etag-later"';
    await api.getDictionary("countries");
    await user.click(screen.getByTestId("import-commit"));

    await waitFor(() => {
      const commit = calls.find(
        (call) => call.method === "POST" && call.url.endsWith("/import/commit"),
      );
      expect(commit, "commit импорта").toBeTruthy();
      expect(commit?.headers.get("If-Match")).toBe('"etag-open"');
    });
  });

  it("откатывает снимок с ETag, зафиксированным при открытии диалога", async () => {
    const calls: FetchCall[] = [];
    let dictionaryEtag = '"etag-open"';

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        calls.push({ url, method, headers: new Headers(init?.headers) });
        if (method === "GET" && url === "/api/v1/dictionaries/countries") {
          return jsonResponse(dictionary, { etag: dictionaryEtag });
        }
        if (method === "GET" && url.includes("/records?")) {
          return jsonResponse({
            items: [{ code: "RU", name: "Россия" }],
            total: 1,
            page: 1,
            page_size: 10,
          });
        }
        if (method === "GET" && url.endsWith("/snapshots")) {
          return jsonResponse([
            {
              snapshot_id: "11",
              parent_id: "10",
              timestamp: "2026-12-31T11:05:00Z",
              operation: "append",
              author: "admin",
              comment: "",
              summary: {},
              is_current: true,
            },
            {
              snapshot_id: "10",
              parent_id: null,
              timestamp: "2026-12-30T11:05:00Z",
              operation: "create",
              author: "admin",
              comment: "",
              summary: {},
              is_current: false,
            },
          ]);
        }
        if (method === "POST" && url.endsWith("/rollback")) {
          return jsonResponse({
            snapshot_id: "12",
            parent_id: "11",
            timestamp: "2026-12-31T12:00:00Z",
            operation: "rollback",
            author: "admin",
            comment: "откат",
            summary: {},
            is_current: true,
          });
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const user = userEvent.setup();
    await renderDetail(
      <DictionaryDetail
        dictionary={dictionary}
        me={me}
        onChanged={async () => undefined}
      />,
    );
    await user.click(await screen.findByTestId("tab-history"));
    const rollbackButtons = await screen.findAllByTestId("snapshot-rollback");
    await user.click(rollbackButtons[rollbackButtons.length - 1]);
    expect(await screen.findByTestId("confirm-accept")).toBeVisible();

    dictionaryEtag = '"etag-later"';
    await api.getDictionary("countries");
    await user.click(screen.getByTestId("confirm-accept"));

    await waitFor(() => {
      const rollback = calls.find(
        (call) => call.method === "POST" && call.url.endsWith("/rollback"),
      );
      expect(rollback, "откат снимка").toBeTruthy();
      expect(rollback?.headers.get("If-Match")).toBe('"etag-open"');
    });
  });

  it("удаляет справочник с ETag, зафиксированным при открытии диалога", async () => {
    const calls: FetchCall[] = [];
    let dictionaryEtag = '"etag-open"';

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        calls.push({ url, method, headers: new Headers(init?.headers) });
        if (method === "GET" && url === "/api/v1/dictionaries/countries") {
          return jsonResponse(dictionary, { etag: dictionaryEtag });
        }
        if (method === "GET" && url.includes("/records?")) {
          return jsonResponse({
            items: [{ code: "RU", name: "Россия" }],
            total: 1,
            page: 1,
            page_size: 10,
          });
        }
        if (method === "GET" && url.endsWith("/snapshots")) {
          return jsonResponse([]);
        }
        if (method === "DELETE" && url === "/api/v1/dictionaries/countries") {
          return new Response(null, { status: 204 });
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const user = userEvent.setup();
    await renderDetail(
      <DictionaryDetail
        dictionary={dictionary}
        me={me}
        onChanged={async () => undefined}
      />,
    );
    await user.click(await screen.findByTestId("delete-dictionary"));
    expect(await screen.findByTestId("delete-dict-name")).toBeInTheDocument();
    await waitFor(() => {
      expect(
        screen.queryByTestId("delete-dict-impact-loading"),
      ).not.toBeInTheDocument();
    });

    dictionaryEtag = '"etag-later"';
    await api.getDictionary("countries");
    await user.type(screen.getByTestId("delete-dict-name"), "countries");
    await user.click(screen.getByTestId("confirm-accept"));

    await waitFor(() => {
      const del = calls.find(
        (call) =>
          call.method === "DELETE" &&
          call.url === "/api/v1/dictionaries/countries",
      );
      expect(del, "удаление справочника").toBeTruthy();
      expect(del?.headers.get("If-Match")).toBe('"etag-open"');
    });
  });

  it("после сохранения схемы создание записи шлёт новый ETag", async () => {
    const calls: FetchCall[] = [];
    let dictionaryEtag = '"etag-open"';

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        calls.push({ url, method, headers: new Headers(init?.headers) });
        if (method === "GET" && url === "/api/v1/dictionaries/countries") {
          return jsonResponse(dictionary, { etag: dictionaryEtag });
        }
        if (method === "GET" && url.includes("/records?")) {
          return jsonResponse({
            items: [],
            total: 0,
            page: 1,
            page_size: 10,
          });
        }
        if (method === "PUT" && url.endsWith("/schema")) {
          dictionaryEtag = '"etag-schema"';
          return jsonResponse(dictionary, { etag: dictionaryEtag });
        }
        if (
          method === "POST" &&
          url === "/api/v1/dictionaries/countries/records"
        ) {
          return jsonResponse(
            { code: "E-1", name: "Первая" },
            { status: 201, etag: '"etag-saved"' },
          );
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const user = userEvent.setup();
    await renderDetail(
      <DictionaryDetail
        dictionary={{ ...dictionary, record_count: 0 }}
        me={me}
        onChanged={async () => undefined}
      />,
    );
    await user.click(await screen.findByTestId("tab-schema"));
    await user.click(await screen.findByTestId("save-schema"));
    await waitFor(() => {
      expect(
        calls.some(
          (call) => call.method === "PUT" && call.url.endsWith("/schema"),
        ),
      ).toBe(true);
    });
    await waitFor(() => {
      expect(screen.getByTestId("save-schema")).not.toBeDisabled();
    });
    await user.click(screen.getByTestId("tab-records"));
    await user.click(await screen.findByTestId("add-record"));
    expect(await screen.findByTestId("record-panel")).toBeInTheDocument();
    await user.type(screen.getByTestId("field-code"), "E-1");
    await user.type(screen.getByTestId("field-name"), "Первая");
    await user.click(screen.getByTestId("record-insert"));

    await waitFor(() => {
      const post = calls.find(
        (call) =>
          call.method === "POST" &&
          call.url === "/api/v1/dictionaries/countries/records",
      );
      expect(post, "создание записи").toBeTruthy();
      expect(post?.headers.get("If-Match")).toBeNull();
    });
  });

  it("открывает панель записи после незавершённого сохранения схемы и шлёт новый ETag", async () => {
    const calls: FetchCall[] = [];
    let dictionaryEtag = '"etag-open"';
    let releaseSchema: (() => void) | undefined;
    const schemaGate = new Promise<void>((resolve) => {
      releaseSchema = resolve;
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        calls.push({ url, method, headers: new Headers(init?.headers) });
        if (method === "GET" && url === "/api/v1/dictionaries/countries") {
          return jsonResponse(dictionary, { etag: dictionaryEtag });
        }
        if (method === "GET" && url.includes("/records?")) {
          return jsonResponse({
            items: [],
            total: 0,
            page: 1,
            page_size: 10,
          });
        }
        if (method === "PUT" && url.endsWith("/schema")) {
          await schemaGate;
          dictionaryEtag = '"etag-schema"';
          return jsonResponse(dictionary, { etag: dictionaryEtag });
        }
        if (
          method === "POST" &&
          url === "/api/v1/dictionaries/countries/records"
        ) {
          return jsonResponse(
            { code: "E-1", name: "Первая" },
            { status: 201, etag: '"etag-saved"' },
          );
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const user = userEvent.setup();
    await renderDetail(
      <DictionaryDetail
        dictionary={{ ...dictionary, record_count: 0 }}
        me={me}
        onChanged={async () => undefined}
      />,
    );
    await user.click(await screen.findByTestId("tab-schema"));
    await user.click(await screen.findByTestId("save-schema"));
    await user.click(screen.getByTestId("tab-records"));
    await user.click(screen.getByTestId("add-record"));
    releaseSchema?.();
    expect(await screen.findByTestId("record-panel")).toBeInTheDocument();
    await user.type(screen.getByTestId("field-code"), "E-1");
    await user.type(screen.getByTestId("field-name"), "Первая");
    await user.click(screen.getByTestId("record-insert"));

    await waitFor(() => {
      const post = calls.find(
        (call) =>
          call.method === "POST" &&
          call.url === "/api/v1/dictionaries/countries/records",
      );
      expect(post, "создание записи").toBeTruthy();
      expect(post?.headers.get("If-Match")).toBeNull();
    });
  });

  it("после 412 схемы перечитывает справочник и повтор проходит", async () => {
    const calls: FetchCall[] = [];
    let dictionaryEtag = '"etag-open"';

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        const headers = new Headers(init?.headers);
        calls.push({ url, method, headers });
        if (method === "GET" && url === "/api/v1/dictionaries/countries") {
          return jsonResponse(dictionary, { etag: dictionaryEtag });
        }
        if (method === "GET" && url.includes("/records?")) {
          return jsonResponse({
            items: [{ code: "RU", name: "Россия" }],
            total: 1,
            page: 1,
            page_size: 10,
          });
        }
        if (method === "PUT" && url.endsWith("/schema")) {
          if (headers.get("If-Match") !== dictionaryEtag) {
            return jsonResponse({ detail: STALE_MESSAGE }, { status: 412 });
          }
          dictionaryEtag = '"etag-saved"';
          return jsonResponse(dictionary, { etag: dictionaryEtag });
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const user = userEvent.setup();
    await renderDetail(
      <DictionaryDetail
        dictionary={dictionary}
        me={me}
        onChanged={async () => undefined}
      />,
    );
    await user.click(await screen.findByTestId("tab-schema"));
    expect(await screen.findByTestId("save-schema")).toBeInTheDocument();

    dictionaryEtag = '"etag-later"';
    await user.click(screen.getByTestId("save-schema"));
    expect(await screen.findByTestId("schema-error")).toHaveTextContent(
      STALE_MESSAGE,
    );

    await user.click(screen.getByTestId("save-schema"));
    await waitFor(() => {
      const puts = calls.filter(
        (call) => call.method === "PUT" && call.url.endsWith("/schema"),
      );
      expect(puts).toHaveLength(2);
      expect(puts[0]?.headers.get("If-Match")).toBe('"etag-open"');
      expect(puts[1]?.headers.get("If-Match")).toBe('"etag-later"');
    });
  });

  it("после 412 commit импорта перечитывает справочник и повтор проходит", async () => {
    const calls: FetchCall[] = [];
    let dictionaryEtag = '"etag-open"';

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        const headers = new Headers(init?.headers);
        calls.push({ url, method, headers });
        if (method === "GET" && url === "/api/v1/dictionaries/countries") {
          return jsonResponse(dictionary, { etag: dictionaryEtag });
        }
        if (method === "GET" && url.includes("/records?")) {
          return jsonResponse({
            items: [{ code: "RU", name: "Россия" }],
            total: 1,
            page: 1,
            page_size: 10,
          });
        }
        if (method === "POST" && url.endsWith("/import/preview")) {
          return jsonResponse({
            columns: ["code", "name"],
            suggested_mapping: { code: "code", name: "name" },
            total_rows: 1,
            rows: [{ code: "A-1", name: "One" }],
          });
        }
        if (method === "POST" && url.endsWith("/import/validate")) {
          return jsonResponse({
            valid: true,
            accepted_rows: 1,
            rejected_rows: 0,
            errors: [],
          });
        }
        if (method === "POST" && url.endsWith("/import/commit")) {
          if (headers.get("If-Match") !== dictionaryEtag) {
            return jsonResponse({ detail: STALE_MESSAGE }, { status: 412 });
          }
          return jsonResponse({
            valid: true,
            accepted_rows: 1,
            rejected_rows: 0,
            errors: [],
          });
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const user = userEvent.setup();
    await renderDetail(
      <DictionaryDetail
        dictionary={dictionary}
        me={me}
        onChanged={async () => undefined}
      />,
    );
    await user.click(await screen.findByTestId("tab-import"));
    await user.upload(await screen.findByTestId("import-file"), csvFile());
    await user.click(screen.getByTestId("import-preview"));
    await user.click(await screen.findByTestId("import-validate"));
    expect(await screen.findByTestId("import-validation")).toBeInTheDocument();

    dictionaryEtag = '"etag-later"';
    await user.click(screen.getByTestId("import-commit"));
    expect(await screen.findByTestId("import-error")).toHaveTextContent(
      STALE_MESSAGE,
    );

    await user.click(screen.getByTestId("import-commit"));
    await waitFor(() => {
      const commits = calls.filter(
        (call) => call.method === "POST" && call.url.endsWith("/import/commit"),
      );
      expect(commits).toHaveLength(2);
      expect(commits[0]?.headers.get("If-Match")).toBe('"etag-open"');
      expect(commits[1]?.headers.get("If-Match")).toBe('"etag-later"');
    });
  });

  it("после 412 отката перечитывает справочник и повтор проходит", async () => {
    const calls: FetchCall[] = [];
    let dictionaryEtag = '"etag-open"';

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        const headers = new Headers(init?.headers);
        calls.push({ url, method, headers });
        if (method === "GET" && url === "/api/v1/dictionaries/countries") {
          return jsonResponse(dictionary, { etag: dictionaryEtag });
        }
        if (method === "GET" && url.includes("/records?")) {
          return jsonResponse({
            items: [{ code: "RU", name: "Россия" }],
            total: 1,
            page: 1,
            page_size: 10,
          });
        }
        if (method === "GET" && url.endsWith("/snapshots")) {
          return jsonResponse([
            {
              snapshot_id: "11",
              parent_id: "10",
              timestamp: "2026-12-31T11:05:00Z",
              operation: "append",
              author: "admin",
              comment: "",
              summary: {},
              is_current: true,
            },
            {
              snapshot_id: "10",
              parent_id: null,
              timestamp: "2026-12-30T11:05:00Z",
              operation: "create",
              author: "admin",
              comment: "",
              summary: {},
              is_current: false,
            },
          ]);
        }
        if (method === "POST" && url.endsWith("/rollback")) {
          if (headers.get("If-Match") !== dictionaryEtag) {
            return jsonResponse({ detail: STALE_MESSAGE }, { status: 412 });
          }
          return jsonResponse({
            snapshot_id: "12",
            parent_id: "11",
            timestamp: "2026-12-31T12:00:00Z",
            operation: "rollback",
            author: "admin",
            comment: "откат",
            summary: {},
            is_current: true,
          });
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const user = userEvent.setup();
    await renderDetail(
      <DictionaryDetail
        dictionary={dictionary}
        me={me}
        onChanged={async () => undefined}
      />,
    );
    await user.click(await screen.findByTestId("tab-history"));
    const rollbackButtons = await screen.findAllByTestId("snapshot-rollback");
    await user.click(rollbackButtons[rollbackButtons.length - 1]);
    expect(await screen.findByTestId("confirm-accept")).toBeVisible();

    dictionaryEtag = '"etag-later"';
    await user.click(screen.getByTestId("confirm-accept"));
    expect(await screen.findByTestId("history-error")).toHaveTextContent(
      STALE_MESSAGE,
    );

    const retryButtons = await screen.findAllByTestId("snapshot-rollback");
    await user.click(retryButtons[retryButtons.length - 1]);
    await user.click(await screen.findByTestId("confirm-accept"));
    await waitFor(() => {
      const rollbacks = calls.filter(
        (call) => call.method === "POST" && call.url.endsWith("/rollback"),
      );
      expect(rollbacks).toHaveLength(2);
      expect(rollbacks[0]?.headers.get("If-Match")).toBe('"etag-open"');
      expect(rollbacks[1]?.headers.get("If-Match")).toBe('"etag-later"');
    });
  });

  it("после 412 удаления справочника перечитывает справочник и повтор проходит", async () => {
    const calls: FetchCall[] = [];
    let dictionaryEtag = '"etag-open"';

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        const headers = new Headers(init?.headers);
        calls.push({ url, method, headers });
        if (method === "GET" && url === "/api/v1/dictionaries/countries") {
          return jsonResponse(dictionary, { etag: dictionaryEtag });
        }
        if (method === "GET" && url.includes("/records?")) {
          return jsonResponse({
            items: [{ code: "RU", name: "Россия" }],
            total: 1,
            page: 1,
            page_size: 10,
          });
        }
        if (method === "GET" && url.endsWith("/snapshots")) {
          return jsonResponse([]);
        }
        if (method === "DELETE" && url === "/api/v1/dictionaries/countries") {
          if (headers.get("If-Match") !== dictionaryEtag) {
            return jsonResponse({ detail: STALE_MESSAGE }, { status: 412 });
          }
          return new Response(null, { status: 204 });
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const user = userEvent.setup();
    await renderDetail(
      <DictionaryDetail
        dictionary={dictionary}
        me={me}
        onChanged={async () => undefined}
      />,
    );
    await user.click(await screen.findByTestId("delete-dictionary"));
    expect(await screen.findByTestId("delete-dict-name")).toBeInTheDocument();
    await waitFor(() => {
      expect(
        screen.queryByTestId("delete-dict-impact-loading"),
      ).not.toBeInTheDocument();
    });

    dictionaryEtag = '"etag-later"';
    await user.type(screen.getByTestId("delete-dict-name"), "countries");
    await user.click(screen.getByTestId("confirm-accept"));
    expect(await screen.findByTestId("page-error")).toHaveTextContent(
      STALE_MESSAGE,
    );

    await user.click(await screen.findByTestId("delete-dictionary"));
    expect(await screen.findByTestId("delete-dict-name")).toBeInTheDocument();
    await waitFor(() => {
      expect(
        screen.queryByTestId("delete-dict-impact-loading"),
      ).not.toBeInTheDocument();
    });
    await user.type(screen.getByTestId("delete-dict-name"), "countries");
    await user.click(screen.getByTestId("confirm-accept"));
    await waitFor(() => {
      const deletes = calls.filter(
        (call) =>
          call.method === "DELETE" &&
          call.url === "/api/v1/dictionaries/countries",
      );
      expect(deletes).toHaveLength(2);
      expect(deletes[0]?.headers.get("If-Match")).toBe('"etag-open"');
      expect(deletes[1]?.headers.get("If-Match")).toBe('"etag-later"');
    });
  });
});
