import { render, screen } from "@testing-library/react";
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

const fields = [
  {
    name: "code",
    type: "string" as const,
    required: true,
    primary_key: true,
    unique: true,
    description: "Код",
    system: false,
  },
  {
    name: "name",
    type: "string" as const,
    required: true,
    primary_key: false,
    unique: false,
    description: "Название",
    system: false,
  },
];

const countries: Dictionary = {
  name: "countries",
  schema: "dicts",
  qualified_name: "dicts.countries",
  title: "Страны",
  description: "",
  fields,
  current_snapshot_id: "1",
  record_count: 5,
  historized: false,
  valid_from_column: "valid_from_dttm",
  valid_to_column: "valid_to_dttm",
};

const products: Dictionary = {
  ...countries,
  name: "products",
  qualified_name: "dicts.products",
  title: "Товары",
  record_count: 2,
  historized: true,
};

const me: Me = {
  username: "admin",
  role: "admin",
  permissions: ["dict.write_records", "dict.read"],
};

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json", ETag: '"1"' },
  });
}

function recordPage(code: string, total: number) {
  return {
    items: [{ code, name: `Имя ${code}` }],
    total,
    page: 1,
    page_size: 10,
    record_keys: [JSON.stringify([code])],
    record_etags: { [JSON.stringify([code])]: `"rec-${code}"` },
  };
}

async function renderPanel(ui: ReactElement) {
  const querySpecifier = "@tanstack/react-query";
  const query = (await import(/* @vite-ignore */ querySpecifier)) as {
    QueryClient: new (options: unknown) => object;
    QueryClientProvider: (props: {
      client: unknown;
      children: ReactNode;
    }) => ReactElement;
  };
  const client = new query.QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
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

describe("смена справочника не показывает чужие записи", () => {
  it("после смены справочника не держит строки предыдущего, пока новый список грузится", async () => {
    let releaseProducts: (() => void) | undefined;
    const productsGate = new Promise<void>((resolve) => {
      releaseProducts = resolve;
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/v1/dictionaries/countries") {
          return jsonResponse(countries);
        }
        if (url === "/api/v1/dictionaries/products") {
          return jsonResponse(products);
        }
        if (url.includes("/dictionaries/countries/records?")) {
          return jsonResponse(recordPage("RU", 5));
        }
        if (url.includes("/dictionaries/products/records?")) {
          await productsGate;
          return jsonResponse(recordPage("A-1", 2));
        }
        return jsonResponse({ detail: `unexpected ${url}` });
      }),
    );

    const view = await renderPanel(
      <RecordsPanel
        key={countries.name}
        dictionary={countries}
        me={me}
        snapshotId={null}
      />,
    );
    expect(await screen.findByText("RU")).toBeInTheDocument();
    expect(screen.getByTestId("page-status")).toHaveTextContent("5 записей");

    view.rerender(
      <RecordsPanel
        key={products.name}
        dictionary={products}
        me={me}
        snapshotId={null}
      />,
    );

    expect(screen.queryByText("RU")).not.toBeInTheDocument();
    expect(screen.queryByTestId("page-status")).toBeNull();

    releaseProducts?.();
    expect(await screen.findByText("A-1")).toBeInTheDocument();
    expect(screen.getByTestId("page-status")).toHaveTextContent("2 записей");
    expect(screen.queryByText("RU")).not.toBeInTheDocument();
  });

  it("поздний ответ предыдущего справочника не попадает в таблицу нового", async () => {
    let releaseCountries: (() => void) | undefined;
    const countriesGate = new Promise<void>((resolve) => {
      releaseCountries = resolve;
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/v1/dictionaries/countries") {
          return jsonResponse(countries);
        }
        if (url === "/api/v1/dictionaries/products") {
          return jsonResponse(products);
        }
        if (url.includes("/dictionaries/countries/records?")) {
          await countriesGate;
          return jsonResponse(recordPage("RU", 5));
        }
        if (url.includes("/dictionaries/products/records?")) {
          return jsonResponse(recordPage("A-1", 2));
        }
        return jsonResponse({ detail: `unexpected ${url}` });
      }),
    );

    const view = await renderPanel(
      <RecordsPanel
        key={countries.name}
        dictionary={countries}
        me={me}
        snapshotId={null}
      />,
    );

    view.rerender(
      <RecordsPanel
        key={products.name}
        dictionary={products}
        me={me}
        snapshotId={null}
      />,
    );
    expect(await screen.findByText("A-1")).toBeInTheDocument();
    expect(screen.getByTestId("page-status")).toHaveTextContent("2 записей");

    releaseCountries?.();
    await Promise.resolve();
    expect(screen.getByText("A-1")).toBeInTheDocument();
    expect(screen.queryByText("RU")).not.toBeInTheDocument();
    expect(screen.getByTestId("page-status")).toHaveTextContent("2 записей");
  });

  it("при смене dictionary без remount не показывает строки предыдущего справочника", async () => {
    let releaseProducts: (() => void) | undefined;
    const productsGate = new Promise<void>((resolve) => {
      releaseProducts = resolve;
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/v1/dictionaries/countries") {
          return jsonResponse(countries);
        }
        if (url === "/api/v1/dictionaries/products") {
          return jsonResponse(products);
        }
        if (url.includes("/dictionaries/countries/records?")) {
          return jsonResponse(recordPage("RU", 5));
        }
        if (url.includes("/dictionaries/products/records?")) {
          await productsGate;
          return jsonResponse(recordPage("A-1", 2));
        }
        return jsonResponse({ detail: `unexpected ${url}` });
      }),
    );

    const view = await renderPanel(
      <RecordsPanel dictionary={countries} me={me} snapshotId={null} />,
    );
    expect(await screen.findByText("RU")).toBeInTheDocument();

    view.rerender(
      <RecordsPanel dictionary={products} me={me} snapshotId={null} />,
    );

    expect(screen.queryByText("RU")).not.toBeInTheDocument();
    expect(screen.queryByTestId("page-status")).toBeNull();

    releaseProducts?.();
    expect(await screen.findByText("A-1")).toBeInTheDocument();
    expect(screen.queryByText("RU")).not.toBeInTheDocument();
  });
});
