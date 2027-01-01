import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement, ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { RecordsPanel } from "@/features/records/RecordsPanel";
import type { Dictionary, Me } from "@/shared/api/types";

vi.mock("@/shared/auth/session", () => ({
  getToken: vi.fn(async () => "unit-token"),
  getBusinessTimezone: () => "Europe/Moscow",
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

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

const me: Me = {
  username: "admin",
  role: "admin",
  permissions: ["dict.write_records", "dict.read"],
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
  const query = await import("@tanstack/react-query");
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
  return render(ui, { wrapper });
}

beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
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
});

describe("ключ record_etags SCD2 с микросекундами", () => {
  it.each([
    ["2024-06-10T16:45:00.123456", '["A-1","2024-06-10T16:45:00.123456Z"]'],
    ["2024-06-10T08:00:00.000001", '["A-1","2024-06-10T08:00:00.000001Z"]'],
  ])(
    "PUT historized-строки с valid_from %s уходит с ETag записи",
    async (validFrom, mapKey) => {
      const calls: { method: string; url: string; headers: Headers }[] = [];
      const recordEtag = '"rec-micro"';

      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          const method = (init?.method ?? "GET").toUpperCase();
          const headers = new Headers(init?.headers);
          calls.push({ url, method, headers });
          if (method === "GET" && url === "/api/v1/dictionaries/products") {
            return jsonResponse(products, { etag: '"1"' });
          }
          if (method === "GET" && url.includes("/records?")) {
            return jsonResponse({
              items: [
                {
                  sku: "A-1",
                  title: "Ставка 4",
                  valid_from_dttm: validFrom,
                  valid_to_dttm: "9999-12-31T23:59:59",
                },
              ],
              total: 1,
              page: 1,
              page_size: 10,
              record_keys: [mapKey],
              record_etags: { [mapKey]: recordEtag },
            });
          }
          if (
            method === "PUT" &&
            url === "/api/v1/dictionaries/products/records"
          ) {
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
      await user.click(screen.getByTestId("record-save"));

      await waitFor(() => {
        const put = calls.find(
          (call) =>
            call.method === "PUT" &&
            call.url === "/api/v1/dictionaries/products/records",
        );
        expect(put, "сохранение записи").toBeTruthy();
        expect(put?.headers.get("If-Match")).toBe(recordEtag);
      });
    },
  );
});
