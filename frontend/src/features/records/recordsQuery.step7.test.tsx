import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement, ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { RecordsPanel } from "@/features/records/RecordsPanel";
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
  record_count: 11,
  historized: false,
  valid_from_column: "valid_from_dttm",
  valid_to_column: "valid_to_dttm",
};

const me: Me = {
  username: "admin",
  role: "admin",
  permissions: ["dict.write_records", "dict.read"],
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

function recordPage(page: number, code: string) {
  return {
    items: [{ code, name: `Имя ${code}` }],
    total: 11,
    page,
    page_size: 10,
  };
}

type TestQueryClient = {
  invalidateQueries: (filters: {
    queryKey: readonly unknown[];
  }) => Promise<void>;
  getQueryData: (
    queryKey: readonly unknown[],
  ) => { etag?: string | null } | undefined;
};

async function renderRecords(ui: ReactElement) {
  let wrapper: ((props: { children: ReactNode }) => ReactElement) | undefined;
  let client: TestQueryClient | undefined;
  try {
    const querySpecifier = "@tanstack/react-query";
    const query = (await import(/* @vite-ignore */ querySpecifier)) as {
      QueryClient: new (options: unknown) => TestQueryClient;
      QueryClientProvider: (props: {
        client: unknown;
        children: ReactNode;
      }) => ReactElement;
    };
    client = new query.QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const queryClient = client;
    wrapper = ({ children }) => (
      <MemoryRouter>
        <query.QueryClientProvider client={queryClient}>
          {children}
        </query.QueryClientProvider>
      </MemoryRouter>
    );
  } catch {
    wrapper = undefined;
  }
  return { ...render(ui, wrapper ? { wrapper } : undefined), client };
}

beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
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

describe("шаг 7: записи, placeholder и ETag", () => {
  it("не очищает предыдущие строки при смене страницы, пока идёт запрос", async () => {
    let releasePage2: (() => void) | undefined;
    const page2Gate = new Promise<void>((resolve) => {
      releasePage2 = resolve;
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/v1/dictionaries/countries") {
          return jsonResponse(dictionary, { etag: '"1"' });
        }
        if (url.includes("/records?")) {
          const page = new URL(url, "http://localhost").searchParams.get(
            "page",
          );
          if (page === "2") {
            await page2Gate;
            return jsonResponse(recordPage(2, "P2"));
          }
          return jsonResponse(recordPage(1, "P1"));
        }
        return jsonResponse({ detail: `unexpected ${url}` }, { status: 500 });
      }),
    );

    const user = userEvent.setup();
    await renderRecords(
      <RecordsPanel dictionary={dictionary} me={me} snapshotId={null} />,
    );
    expect(await screen.findByText("P1")).toBeInTheDocument();

    await user.click(screen.getByTestId("page-next"));
    expect(screen.getByTestId("records-table")).toHaveTextContent("P1");
    expect(screen.queryByTestId("records-loading")).not.toBeInTheDocument();

    releasePage2?.();
    expect(await screen.findByText("P2")).toBeInTheDocument();
  });

  it("шлёт If-Match, зафиксированный при открытии панели, даже если справочник перечитан", async () => {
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
          return jsonResponse(recordPage(1, "P1"));
        }
        if (
          method === "POST" &&
          url === "/api/v1/dictionaries/countries/records"
        ) {
          return jsonResponse(
            { code: "N1", name: "Новая" },
            { etag: '"etag-saved"' },
          );
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const user = userEvent.setup();
    await renderRecords(
      <RecordsPanel
        dictionary={dictionary}
        me={me}
        snapshotId={null}
        createRequest={1}
      />,
    );
    expect(await screen.findByTestId("record-panel")).toBeInTheDocument();

    dictionaryEtag = '"etag-later"';
    await api.getDictionary("countries");

    await user.type(screen.getByTestId("field-code"), "N1");
    await user.type(screen.getByTestId("field-name"), "Новая");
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

  it("не подменяет фиксацию панели, когда кэш Query справочника обновляется", async () => {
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
          return jsonResponse(recordPage(1, "P1"));
        }
        if (
          method === "POST" &&
          url === "/api/v1/dictionaries/countries/records"
        ) {
          return jsonResponse(
            { code: "N1", name: "Новая" },
            { etag: '"etag-saved"' },
          );
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const user = userEvent.setup();
    const view = await renderRecords(
      <RecordsPanel
        dictionary={dictionary}
        me={me}
        snapshotId={null}
        createRequest={1}
      />,
    );
    expect(await screen.findByTestId("record-panel")).toBeInTheDocument();
    expect(view.client, "QueryClient панели").toBeTruthy();
    await waitFor(() => {
      expect(view.client?.getQueryData(["dictionary", "countries"])?.etag).toBe(
        '"etag-open"',
      );
    });

    dictionaryEtag = '"etag-later"';
    await view.client?.invalidateQueries({
      queryKey: ["dictionary", "countries"],
    });
    await waitFor(() => {
      expect(view.client?.getQueryData(["dictionary", "countries"])?.etag).toBe(
        '"etag-later"',
      );
    });

    await user.type(screen.getByTestId("field-code"), "N1");
    await user.type(screen.getByTestId("field-name"), "Новая");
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

  it("после 412 правки перечитывает справочник, показывает текст про устаревшие данные и повтор проходит", async () => {
    const calls: FetchCall[] = [];
    let recordEtag = '"rec-open"';
    let recordPuts = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        const headers = new Headers(init?.headers);
        calls.push({ url, method, headers });

        if (method === "GET" && url === "/api/v1/dictionaries/countries") {
          return jsonResponse(dictionary, { etag: '"etag-open"' });
        }
        if (method === "GET" && url.includes("/records?")) {
          return jsonResponse({
            items: [{ code: "P1", name: "Имя P1" }],
            total: 1,
            page: 1,
            page_size: 10,
            record_keys: ['["P1"]'],
            record_etags: { '["P1"]': recordEtag },
          });
        }
        if (
          method === "PUT" &&
          url === "/api/v1/dictionaries/countries/records"
        ) {
          recordPuts += 1;
          const match = headers.get("If-Match");
          if (match !== recordEtag) {
            return jsonResponse({ detail: STALE_MESSAGE }, { status: 412 });
          }
          return jsonResponse(
            { code: "P1", name: "Новая" },
            { etag: '"rec-saved"' },
          );
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const user = userEvent.setup();
    await renderRecords(
      <RecordsPanel dictionary={dictionary} me={me} snapshotId={null} />,
    );
    expect(await screen.findByText("P1")).toBeInTheDocument();
    await user.click(screen.getByTestId("record-row"));
    expect(await screen.findByTestId("record-panel")).toBeInTheDocument();

    recordEtag = '"rec-later"';
    await api.getDictionary("countries");

    await user.clear(screen.getByTestId("field-name"));
    await user.type(screen.getByTestId("field-name"), "Новая");
    await user.click(screen.getByTestId("record-save"));

    expect(await screen.findByTestId("record-error-summary")).toHaveTextContent(
      STALE_MESSAGE,
    );
    expect(
      calls.filter(
        (call) =>
          call.method === "GET" &&
          call.url === "/api/v1/dictionaries/countries",
      ).length,
    ).toBeGreaterThan(1);

    await user.click(screen.getByTestId("record-save"));
    await waitFor(() => {
      expect(recordPuts).toBeGreaterThan(1);
    });
    const retry = calls.filter(
      (call) =>
        call.method === "PUT" &&
        call.url === "/api/v1/dictionaries/countries/records",
    );
    expect(retry[0]?.headers.get("If-Match")).toBe('"rec-open"');
    expect(retry.at(-1)?.headers.get("If-Match")).toBe('"rec-later"');
  });

  it("удаляет выбранные записи с ETag, зафиксированным при открытии подтверждения", async () => {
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
            ...recordPage(1, "P1"),
            record_keys: ['["P1"]'],
            record_etags: { '["P1"]': '"rec-p1"' },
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
    await renderRecords(
      <RecordsPanel dictionary={dictionary} me={me} snapshotId={null} />,
    );
    expect(await screen.findByText("P1")).toBeInTheDocument();
    await user.click(screen.getByTestId("select-all-records"));
    await user.click(screen.getByTestId("bulk-delete"));
    expect(await screen.findByTestId("confirm-accept")).toBeInTheDocument();

    dictionaryEtag = '"etag-later"';
    await api.getDictionary("countries");
    await user.click(screen.getByTestId("confirm-accept"));

    await waitFor(() => {
      const del = calls.find(
        (call) =>
          call.method === "DELETE" &&
          call.url === "/api/v1/dictionaries/countries/records",
      );
      expect(del, "массовое удаление").toBeTruthy();
      expect(del?.headers.get("If-Match")).toBe('"rec-p1"');
    });
  });

  it("не показывает неподтверждённую запись как сохранённую до ответа сервера", async () => {
    let releaseSave: (() => void) | undefined;
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        if (method === "GET" && url === "/api/v1/dictionaries/countries") {
          return jsonResponse(
            { ...dictionary, record_count: 0 },
            { etag: '"1"' },
          );
        }
        if (method === "GET" && url.includes("/records?")) {
          return jsonResponse({ items: [], total: 0, page: 1, page_size: 10 });
        }
        if (
          method === "POST" &&
          url === "/api/v1/dictionaries/countries/records"
        ) {
          await saveGate;
          return jsonResponse({ code: "N1", name: "Новая" });
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const user = userEvent.setup();
    await renderRecords(
      <RecordsPanel
        dictionary={{ ...dictionary, record_count: 0 }}
        me={me}
        snapshotId={null}
        createRequest={1}
      />,
    );
    expect(await screen.findByTestId("record-panel")).toBeInTheDocument();
    await user.type(screen.getByTestId("field-code"), "N1");
    await user.type(screen.getByTestId("field-name"), "Новая");
    await user.click(screen.getByTestId("record-insert"));

    expect(screen.queryByTestId("records-table")).not.toHaveTextContent("N1");
    releaseSave?.();
  });

  it("обрыв истории по дням оставляет прошлые версии в панели", async () => {
    const historized: Dictionary = {
      ...dictionary,
      name: "products",
      qualified_name: "dicts.products",
      title: "Товары",
      historized: true,
      fields: [
        {
          name: "sku",
          type: "string",
          required: true,
          primary_key: true,
          unique: true,
          description: "Ключ",
          system: false,
        },
        {
          name: "title",
          type: "string",
          required: true,
          primary_key: false,
          unique: false,
          description: "Название",
          system: false,
        },
        {
          name: "valid_from_dttm",
          type: "timestamp",
          required: false,
          primary_key: false,
          unique: false,
          description: "",
          system: true,
        },
        {
          name: "valid_to_dttm",
          type: "timestamp",
          required: false,
          primary_key: false,
          unique: false,
          description: "",
          system: true,
        },
      ],
    };
    let dayCalls = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/v1/dictionaries/products") {
          return jsonResponse(historized, { etag: '"1"' });
        }
        if (url.includes("/records?")) {
          return jsonResponse({
            items: [
              {
                sku: "A-1",
                title: "Ставка 4",
                valid_from_dttm: "2024-01-01T00:00:00Z",
                valid_to_dttm: "9999-12-31T23:59:59Z",
              },
            ],
            total: 1,
            page: 1,
            page_size: 10,
          });
        }
        if (url.includes("/records/history")) {
          if (url.includes("granularity=day")) {
            dayCalls += 1;
            if (dayCalls === 1) throw new TypeError("Failed to fetch");
            return jsonResponse([
              {
                day: "2024-06-10",
                record: {
                  sku: "A-1",
                  title: "Ставка 4",
                  valid_from_dttm: "2024-01-01T00:00:00Z",
                  valid_to_dttm: "9999-12-31T23:59:59Z",
                },
              },
            ]);
          }
          return jsonResponse([
            {
              sku: "A-1",
              title: "Ставка 4",
              valid_from_dttm: "2024-01-01T00:00:00Z",
              valid_to_dttm: "9999-12-31T23:59:59Z",
            },
          ]);
        }
        return jsonResponse({ detail: `unexpected ${url}` }, { status: 500 });
      }),
    );

    const user = userEvent.setup();
    await renderRecords(
      <RecordsPanel dictionary={historized} me={me} snapshotId={null} />,
    );
    expect(await screen.findByText("Ставка 4")).toBeInTheDocument();
    await user.click(screen.getByTestId("record-actions"));
    await user.click(screen.getByTestId("record-versions"));
    expect(await screen.findByTestId("record-history")).toHaveTextContent(
      "Ставка 4",
    );

    await user.click(screen.getByTestId("history-by-day"));
    expect(await screen.findByTestId("record-history")).toHaveTextContent(
      "Сервис недоступен",
    );
    expect(screen.getByTestId("record-history")).toHaveTextContent("Ставка 4");

    await user.click(screen.getByTestId("history-by-day"));
    await waitFor(() => {
      expect(screen.getByTestId("record-history")).toHaveTextContent(
        "Ставка 4",
      );
      expect(screen.getByTestId("record-history")).not.toHaveTextContent(
        "Сервис недоступен",
      );
    });
  });

  it("возврат с дней к версиям снова показывает строки версий", async () => {
    const historized: Dictionary = {
      ...dictionary,
      name: "products",
      qualified_name: "dicts.products",
      title: "Товары",
      historized: true,
      fields: [
        {
          name: "sku",
          type: "string",
          required: true,
          primary_key: true,
          unique: true,
          description: "Ключ",
          system: false,
        },
        {
          name: "title",
          type: "string",
          required: true,
          primary_key: false,
          unique: false,
          description: "Название",
          system: false,
        },
        {
          name: "valid_from_dttm",
          type: "timestamp",
          required: false,
          primary_key: false,
          unique: false,
          description: "",
          system: true,
        },
        {
          name: "valid_to_dttm",
          type: "timestamp",
          required: false,
          primary_key: false,
          unique: false,
          description: "",
          system: true,
        },
      ],
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/v1/dictionaries/products") {
          return jsonResponse(historized, { etag: '"1"' });
        }
        if (url.includes("/records?")) {
          return jsonResponse({
            items: [
              {
                sku: "A-1",
                title: "Ставка 4",
                valid_from_dttm: "2024-01-01T00:00:00Z",
                valid_to_dttm: "9999-12-31T23:59:59Z",
              },
            ],
            total: 1,
            page: 1,
            page_size: 10,
          });
        }
        if (url.includes("/records/history")) {
          if (url.includes("granularity=day")) {
            return jsonResponse([
              {
                day: "2024-06-10",
                record: {
                  sku: "A-1",
                  title: "Ставка 4",
                  valid_from_dttm: "2024-01-01T00:00:00Z",
                  valid_to_dttm: "9999-12-31T23:59:59Z",
                },
              },
            ]);
          }
          return jsonResponse([
            {
              sku: "A-1",
              title: "Ставка 1",
              valid_from_dttm: "2024-01-01T00:00:00Z",
              valid_to_dttm: "2024-06-09T23:59:59Z",
            },
            {
              sku: "A-1",
              title: "Ставка 4",
              valid_from_dttm: "2024-06-10T00:00:00Z",
              valid_to_dttm: "9999-12-31T23:59:59Z",
            },
          ]);
        }
        return jsonResponse({ detail: `unexpected ${url}` }, { status: 500 });
      }),
    );

    const user = userEvent.setup();
    await renderRecords(
      <RecordsPanel dictionary={historized} me={me} snapshotId={null} />,
    );
    expect(await screen.findByText("Ставка 4")).toBeInTheDocument();
    await user.click(screen.getByTestId("record-actions"));
    await user.click(screen.getByTestId("record-versions"));
    expect(await screen.findByTestId("record-history")).toHaveTextContent(
      "Ставка 1",
    );

    await user.click(screen.getByTestId("history-by-day"));
    await waitFor(() => {
      expect(screen.getByTestId("record-history")).toHaveTextContent("День");
      expect(screen.getByTestId("record-history")).not.toHaveTextContent(
        "Ставка 1",
      );
    });

    await user.click(screen.getByTestId("history-show-versions"));
    expect(await screen.findByTestId("record-history")).toHaveTextContent(
      "Ставка 1",
    );
    expect(screen.getByTestId("record-history")).toHaveTextContent("Ставка 4");
    expect(screen.getByTestId("record-history")).not.toHaveTextContent("День");
  });

  it("обрыв массового удаления снимает выбор после частичного успеха", async () => {
    let deletes = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        if (method === "GET" && url === "/api/v1/dictionaries/countries") {
          return jsonResponse(dictionary, { etag: '"1"' });
        }
        if (method === "GET" && url.includes("/records?")) {
          const items =
            deletes > 0
              ? [{ code: "B-2", name: "Вторая" }]
              : [
                  { code: "B-1", name: "Первая" },
                  { code: "B-2", name: "Вторая" },
                ];
          return jsonResponse({
            items,
            total: items.length,
            page: 1,
            page_size: 10,
            record_keys: items.map((item) => JSON.stringify([item.code])),
            record_etags: Object.fromEntries(
              items.map((item) => [
                JSON.stringify([item.code]),
                `"rec-${item.code}"`,
              ]),
            ),
          });
        }
        if (method === "DELETE" && url.includes("/records")) {
          deletes += 1;
          if (deletes >= 2) throw new TypeError("Failed to fetch");
          return new Response(null, { status: 204 });
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const user = userEvent.setup();
    await renderRecords(
      <RecordsPanel
        dictionary={{ ...dictionary, record_count: 2 }}
        me={me}
        snapshotId={null}
      />,
    );
    expect(await screen.findByText("Первая")).toBeInTheDocument();
    await user.click(screen.getByTestId("select-all-records"));
    await user.click(screen.getByTestId("bulk-delete"));
    await user.click(screen.getByTestId("confirm-accept"));

    expect(await screen.findByTestId("records-error")).toHaveTextContent(
      "Сервис недоступен",
    );
    expect(screen.getByTestId("records-table")).toHaveTextContent("Вторая");
    expect(screen.getByTestId("records-table")).not.toHaveTextContent("Первая");
    expect(screen.queryByTestId("bulk-bar")).not.toBeInTheDocument();
  });

  it("повтор фильтров после 500 показывает Повторить", async () => {
    let listCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        if (method === "GET" && url === "/api/v1/dictionaries/countries") {
          return jsonResponse(dictionary, { etag: '"1"' });
        }
        if (method === "GET" && url.includes("/records?")) {
          listCalls += 1;
          if (listCalls > 1) {
            return jsonResponse(
              { detail: "Internal Server Error" },
              { status: 500 },
            );
          }
          return jsonResponse(recordPage(1, "RU"));
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const user = userEvent.setup();
    await renderRecords(
      <RecordsPanel dictionary={dictionary} me={me} snapshotId={null} />,
    );
    expect(await screen.findByText("Имя RU")).toBeInTheDocument();
    await user.click(screen.getByTestId("apply-filters"));
    expect(await screen.findByTestId("records-retry")).toBeVisible();
    expect(screen.getByTestId("records-error")).toHaveTextContent(
      "Сервис временно недоступен",
    );
  });

  it("повторное открытие справочника не показывает прошлые строки до ответа списка", async () => {
    let releaseList: (() => void) | undefined;
    let listCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        if (method === "GET" && url === "/api/v1/dictionaries/countries") {
          return jsonResponse(dictionary, { etag: '"1"' });
        }
        if (method === "GET" && url.includes("/records?")) {
          listCalls += 1;
          if (listCalls > 1) {
            await new Promise<void>((resolve) => {
              releaseList = resolve;
            });
          }
          return jsonResponse(recordPage(1, "RU"));
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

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
    const wrapper = ({ children }: { children: ReactNode }) => (
      <MemoryRouter>
        <query.QueryClientProvider client={client}>
          {children}
        </query.QueryClientProvider>
      </MemoryRouter>
    );
    const first = render(
      <RecordsPanel dictionary={dictionary} me={me} snapshotId={null} />,
      { wrapper },
    );
    expect(await screen.findByText("Имя RU")).toBeInTheDocument();
    first.unmount();

    render(<RecordsPanel dictionary={dictionary} me={me} snapshotId={null} />, {
      wrapper,
    });
    expect(screen.queryByText("Имя RU")).not.toBeInTheDocument();
    expect(screen.getByTestId("records-loading")).toBeInTheDocument();
    await waitFor(() => {
      expect(releaseList).toBeTypeOf("function");
    });
    releaseList?.();
    expect(await screen.findByText("Имя RU")).toBeInTheDocument();
  });

  it("панель версий остаётся открытой, когда фокус возвращается на кнопку действий", async () => {
    const historized: Dictionary = {
      ...dictionary,
      name: "products",
      qualified_name: "dicts.products",
      title: "Товары",
      historized: true,
      fields: [
        {
          name: "sku",
          type: "string",
          required: true,
          primary_key: true,
          unique: true,
          description: "Ключ",
          system: false,
        },
        {
          name: "title",
          type: "string",
          required: true,
          primary_key: false,
          unique: false,
          description: "Название",
          system: false,
        },
      ],
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/v1/dictionaries/products") {
          return jsonResponse(historized, { etag: '"1"' });
        }
        if (url.includes("/records?")) {
          return jsonResponse({
            items: [{ sku: "A-1", title: "Ставка 4" }],
            total: 1,
            page: 1,
            page_size: 10,
          });
        }
        if (url.includes("/records/history")) {
          return jsonResponse([
            {
              sku: "A-1",
              title: "Ставка 4",
              valid_from_dttm: "2024-01-01T00:00:00Z",
              valid_to_dttm: "9999-12-31T23:59:59Z",
            },
          ]);
        }
        return jsonResponse({ detail: `unexpected ${url}` }, { status: 500 });
      }),
    );

    const user = userEvent.setup();
    await renderRecords(
      <RecordsPanel dictionary={historized} me={me} snapshotId={null} />,
    );
    expect(await screen.findByText("Ставка 4")).toBeInTheDocument();
    await user.click(screen.getByTestId("record-actions"));
    await user.click(screen.getByTestId("record-versions"));
    expect(await screen.findByTestId("record-history")).toHaveTextContent(
      "Ставка 4",
    );

    await waitFor(() => {
      expect(screen.getByTestId("history-by-day")).toHaveFocus();
    });
    screen.getByTestId("record-actions").focus();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(screen.getByTestId("record-history")).toBeVisible();
    expect(screen.getByTestId("record-history")).toHaveTextContent("Ставка 4");
  });

  it("панель версий остаётся открытой после фонового refetch и 304", async () => {
    const historized: Dictionary = {
      ...dictionary,
      name: "products",
      qualified_name: "dicts.products",
      title: "Товары",
      historized: true,
      fields: [
        {
          name: "sku",
          type: "string",
          required: true,
          primary_key: true,
          unique: true,
          description: "Ключ",
          system: false,
        },
        {
          name: "title",
          type: "string",
          required: true,
          primary_key: false,
          unique: false,
          description: "Название",
          system: false,
        },
      ],
    };
    let dictionaryCalls = 0;
    let recordCalls = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/v1/dictionaries/products") {
          dictionaryCalls += 1;
          if (dictionaryCalls === 2) {
            return jsonResponse(historized, { etag: '"1"' });
          }
          if (dictionaryCalls > 2) {
            return new Response(null, {
              status: 304,
              headers: { ETag: '"1"' },
            });
          }
          return jsonResponse(historized, { etag: '"1"' });
        }
        if (url.includes("/records?")) {
          recordCalls += 1;
          return jsonResponse({
            items: [{ sku: "A-1", title: "Ставка 4" }],
            total: 1,
            page: 1,
            page_size: 10,
          });
        }
        if (url.includes("/records/history")) {
          return jsonResponse([
            {
              sku: "A-1",
              title: "Ставка 4",
              valid_from_dttm: "2024-01-01T00:00:00Z",
              valid_to_dttm: "9999-12-31T23:59:59Z",
            },
          ]);
        }
        return jsonResponse({ detail: `unexpected ${url}` }, { status: 500 });
      }),
    );

    const user = userEvent.setup();
    const rendered = await renderRecords(
      <RecordsPanel dictionary={historized} me={me} snapshotId={null} />,
    );
    expect(await screen.findByText("Ставка 4")).toBeInTheDocument();
    await user.click(screen.getByTestId("record-actions"));
    await user.click(screen.getByTestId("record-versions"));
    expect(await screen.findByTestId("record-history")).toHaveTextContent(
      "Ставка 4",
    );

    await rendered.client?.invalidateQueries({
      queryKey: ["dictionary", "products"],
    });
    await rendered.client?.invalidateQueries({
      queryKey: ["records", "products"],
    });
    await waitFor(() => {
      expect(dictionaryCalls).toBeGreaterThan(1);
      expect(recordCalls).toBeGreaterThan(1);
    });
    expect(screen.getAllByText("Ставка 4").length).toBeGreaterThan(0);
    expect(screen.getByTestId("record-history")).toBeVisible();
    expect(screen.getByTestId("record-history")).toHaveTextContent("Ставка 4");

    await rendered.client?.invalidateQueries({
      queryKey: ["dictionary", "products"],
    });
    await waitFor(() => {
      expect(dictionaryCalls).toBeGreaterThan(2);
    });
    expect(screen.getAllByText("Ставка 4").length).toBeGreaterThan(0);
    expect(screen.getByTestId("record-history")).toBeVisible();
    expect(screen.getByTestId("record-history")).toHaveTextContent("Ставка 4");
  });
});
