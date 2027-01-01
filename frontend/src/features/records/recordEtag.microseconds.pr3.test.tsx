import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement, ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { RecordsPanel } from "@/features/records/RecordsPanel";
import type { Dictionary, Me } from "@/shared/api/types";
import { getToken } from "@/shared/auth/session";

vi.mock("@/shared/auth/session", () => ({
  getToken: vi.fn(async () => "unit-token"),
  getBusinessTimezone: () => "Europe/Moscow",
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const IF_MATCH_MESSAGE = "Требуется заголовок If-Match с ETag текущего снимка";
const STALE_MESSAGE =
  "Данные устарели: справочник уже изменён. Обновите страницу и повторите действие.";
const FULL_US_KEY = '["A-1","2024-06-10T16:45:00.123456Z"]';
const TRUNCATED_MS_KEY = '["A-1","2024-06-10T16:45:00.123Z"]';

const products: Dictionary = {
  name: "products",
  schema: "dicts",
  qualified_name: "dicts.products",
  title: "Товары",
  description: "",
  fields: [
    {
      name: "sku",
      type: "string",
      required: true,
      primary_key: true,
      unique: true,
      description: "Артикул",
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
  current_snapshot_id: "1",
  record_count: 1,
  historized: true,
  valid_from_column: "valid_from_dttm",
  valid_to_column: "valid_to_dttm",
};

const countries: Dictionary = {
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

async function renderRecords(ui: ReactElement) {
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
      <MemoryRouter>
        <query.QueryClientProvider client={client}>
          {children}
        </query.QueryClientProvider>
      </MemoryRouter>
    );
  } catch {
    wrapper = ({ children }) => <MemoryRouter>{children}</MemoryRouter>;
  }
  return render(ui, { wrapper });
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

describe("PR3: сохранение SCD2 с микросекундами", () => {
  it("правка SCD2 с valid_from в микросекундах шлёт If-Match ключа backend", async () => {
    const calls: FetchCall[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        const headers = new Headers(init?.headers);
        calls.push({ url, method, headers });
        if (method === "GET" && url === "/api/v1/dictionaries/products") {
          return jsonResponse(products, { etag: '"dict-1"' });
        }
        if (method === "GET" && url.includes("/records?")) {
          return jsonResponse({
            items: [
              {
                sku: "A-1",
                title: "Ставка 4",
                valid_from_dttm: "2024-06-10T16:45:00.123456",
                valid_to_dttm: "9999-12-31T23:59:59.000000",
              },
            ],
            total: 1,
            page: 1,
            page_size: 10,
            record_keys: ["backend-key-us"],
            record_etags: { "backend-key-us": '"rec-us"' },
          });
        }
        if (
          method === "PUT" &&
          url === "/api/v1/dictionaries/products/records"
        ) {
          if (headers.get("If-Match") !== '"rec-us"') {
            return jsonResponse(
              { detail: IF_MATCH_MESSAGE },
              { status: headers.get("If-Match") ? 412 : 428 },
            );
          }
          return jsonResponse(
            { sku: "A-1", title: "Ставка 5" },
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
      <RecordsPanel dictionary={products} me={me} snapshotId={null} />,
    );
    expect(await screen.findByText("Ставка 4")).toBeInTheDocument();
    await user.click(screen.getByTestId("record-row"));
    expect(await screen.findByTestId("record-panel")).toBeInTheDocument();
    await user.clear(screen.getByTestId("field-title"));
    await user.type(screen.getByTestId("field-title"), "Ставка 5");
    await user.clear(screen.getByTestId("effective-at"));
    await user.type(screen.getByTestId("effective-at"), "11.06.2024 00:00");
    await user.click(screen.getByTestId("record-save"));

    await waitFor(() => {
      const put = calls.find(
        (call) =>
          call.method === "PUT" &&
          call.url === "/api/v1/dictionaries/products/records",
      );
      expect(put, "PUT записи").toBeTruthy();
      expect(put?.headers.get("If-Match")).toBe('"rec-us"');
    });
    expect(
      calls.some(
        (call) => call.method === "PUT" && call.headers.get("If-Match") == null,
      ),
    ).toBe(false);
    expect(TRUNCATED_MS_KEY).not.toBe(FULL_US_KEY);
  });

  it("правка SCD1 шлёт If-Match ключа backend", async () => {
    const calls: FetchCall[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        const headers = new Headers(init?.headers);
        calls.push({ url, method, headers });
        if (method === "GET" && url === "/api/v1/dictionaries/countries") {
          return jsonResponse(countries, { etag: '"dict-1"' });
        }
        if (method === "GET" && url.includes("/records?")) {
          return jsonResponse({
            items: [{ code: "RU", name: "Россия" }],
            total: 1,
            page: 1,
            page_size: 10,
            record_keys: ["backend-key-ru"],
            record_etags: { "backend-key-ru": '"rec-ru"' },
          });
        }
        if (
          method === "PUT" &&
          url === "/api/v1/dictionaries/countries/records"
        ) {
          if (headers.get("If-Match") !== '"rec-ru"') {
            return jsonResponse(
              { detail: IF_MATCH_MESSAGE },
              { status: headers.get("If-Match") ? 412 : 428 },
            );
          }
          return jsonResponse(
            { code: "RU", name: "Россия+" },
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
      <RecordsPanel dictionary={countries} me={me} snapshotId={null} />,
    );
    expect(await screen.findByText("Россия")).toBeInTheDocument();
    await user.click(screen.getByTestId("record-row"));
    await user.clear(screen.getByTestId("field-name"));
    await user.type(screen.getByTestId("field-name"), "Россия+");
    await user.click(screen.getByTestId("record-save"));

    await waitFor(() => {
      const put = calls.find(
        (call) =>
          call.method === "PUT" &&
          call.url === "/api/v1/dictionaries/countries/records",
      );
      expect(put?.headers.get("If-Match")).toBe('"rec-ru"');
    });
  });

  it("без ETag записи не шлёт PUT молча и показывает ошибку или перечитывает список", async () => {
    const calls: FetchCall[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        const headers = new Headers(init?.headers);
        calls.push({ url, method, headers });
        if (method === "GET" && url === "/api/v1/dictionaries/products") {
          return jsonResponse(products, { etag: '"dict-1"' });
        }
        if (method === "GET" && url.includes("/records?")) {
          return jsonResponse({
            items: [
              {
                sku: "A-1",
                title: "Ставка 4",
                valid_from_dttm: "2024-06-10T16:45:00.123456",
                valid_to_dttm: "9999-12-31T23:59:59.000000",
              },
            ],
            total: 1,
            page: 1,
            page_size: 10,
            record_keys: [FULL_US_KEY],
            record_etags: {},
          });
        }
        if (
          method === "PUT" &&
          url === "/api/v1/dictionaries/products/records"
        ) {
          return jsonResponse({ detail: IF_MATCH_MESSAGE }, { status: 428 });
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const user = userEvent.setup();
    await renderRecords(
      <RecordsPanel dictionary={products} me={me} snapshotId={null} />,
    );
    expect(await screen.findByText("Ставка 4")).toBeInTheDocument();
    await user.click(screen.getByTestId("record-row"));
    await user.clear(screen.getByTestId("field-title"));
    await user.type(screen.getByTestId("field-title"), "Ставка 5");
    await user.clear(screen.getByTestId("effective-at"));
    await user.type(screen.getByTestId("effective-at"), "11.06.2024 00:00");
    await user.click(screen.getByTestId("record-save"));

    await waitFor(() => {
      const puts = calls.filter(
        (call) =>
          call.method === "PUT" &&
          call.url === "/api/v1/dictionaries/products/records",
      );
      expect(puts.every((call) => call.headers.get("If-Match"))).toBe(true);
      const listed = calls.filter(
        (call) => call.method === "GET" && call.url.includes("/records?"),
      );
      const summary = screen.queryByTestId("record-error-summary");
      expect(
        listed.length > 1 || Boolean(summary?.textContent),
        "нет ETag: перечитать список или показать ошибку",
      ).toBe(true);
    });
  });

  it("ответ 428 на сохранении остаётся в панели явным текстом", async () => {
    const calls: FetchCall[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        calls.push({
          url,
          method,
          headers: new Headers(init?.headers),
        });
        if (method === "GET" && url === "/api/v1/dictionaries/countries") {
          return jsonResponse(countries, { etag: '"dict-1"' });
        }
        if (method === "GET" && url.includes("/records?")) {
          return jsonResponse({
            items: [{ code: "RU", name: "Россия" }],
            total: 1,
            page: 1,
            page_size: 10,
            record_keys: ["backend-key-ru"],
            record_etags: { "backend-key-ru": '"rec-ru"' },
          });
        }
        if (
          method === "PUT" &&
          url === "/api/v1/dictionaries/countries/records"
        ) {
          return jsonResponse({ detail: IF_MATCH_MESSAGE }, { status: 428 });
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const user = userEvent.setup();
    await renderRecords(
      <RecordsPanel dictionary={countries} me={me} snapshotId={null} />,
    );
    expect(await screen.findByText("Россия")).toBeInTheDocument();
    await user.click(screen.getByTestId("record-row"));
    await user.clear(screen.getByTestId("field-name"));
    await user.type(screen.getByTestId("field-name"), "Россия+");
    await user.click(screen.getByTestId("record-save"));
    expect(await screen.findByTestId("record-error-summary")).toHaveTextContent(
      IF_MATCH_MESSAGE,
    );
    expect(screen.getByTestId("record-panel")).toBeInTheDocument();
    const put = calls.find(
      (call) =>
        call.method === "PUT" &&
        call.url === "/api/v1/dictionaries/countries/records",
    );
    expect(put?.headers.get("If-Match")).toBe('"rec-ru"');
  });

  it("параллельная правка той же SCD2-записи показывает 412", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();
        if (method === "GET" && url === "/api/v1/dictionaries/products") {
          return jsonResponse(products, { etag: '"dict-1"' });
        }
        if (method === "GET" && url.includes("/records?")) {
          return jsonResponse({
            items: [
              {
                sku: "A-1",
                title: "Ставка 4",
                valid_from_dttm: "2024-06-10T16:45:00.123456",
                valid_to_dttm: "9999-12-31T23:59:59.000000",
              },
            ],
            total: 1,
            page: 1,
            page_size: 10,
            record_keys: ["backend-key-us"],
            record_etags: { "backend-key-us": '"rec-us"' },
          });
        }
        if (
          method === "PUT" &&
          url === "/api/v1/dictionaries/products/records"
        ) {
          const match = new Headers(init?.headers).get("If-Match");
          if (match !== '"rec-us"') {
            return jsonResponse(
              { detail: IF_MATCH_MESSAGE },
              { status: match ? 412 : 428 },
            );
          }
          return jsonResponse({ detail: STALE_MESSAGE }, { status: 412 });
        }
        return jsonResponse(
          { detail: `unexpected ${method} ${url}` },
          { status: 500 },
        );
      }),
    );

    const user = userEvent.setup();
    await renderRecords(
      <RecordsPanel dictionary={products} me={me} snapshotId={null} />,
    );
    expect(await screen.findByText("Ставка 4")).toBeInTheDocument();
    await user.click(screen.getByTestId("record-row"));
    await user.clear(screen.getByTestId("field-title"));
    await user.type(screen.getByTestId("field-title"), "Ставка 5");
    await user.clear(screen.getByTestId("effective-at"));
    await user.type(screen.getByTestId("effective-at"), "11.06.2024 00:00");
    await user.click(screen.getByTestId("record-save"));
    expect(await screen.findByTestId("record-error-summary")).toHaveTextContent(
      STALE_MESSAGE,
    );
  });
});
