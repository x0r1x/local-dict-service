import { render, screen } from "@testing-library/react";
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
    wrapper = undefined;
  }
  return render(ui, wrapper ? { wrapper } : undefined);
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

describe("шаг 9: фокус сводки ошибок панели записи", () => {
  it("оставляет фокус на record-error-summary после неуспешного record-insert", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/v1/dictionaries/countries") {
          return jsonResponse(dictionary, { etag: '"1"' });
        }
        if (url.includes("/records?")) {
          return jsonResponse({
            items: [{ code: "P1", name: "Имя P1" }],
            total: 11,
            page: 1,
            page_size: 10,
          });
        }
        return jsonResponse({ detail: `unexpected ${url}` }, { status: 500 });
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

    await user.click(screen.getByTestId("record-insert"));
    const summary = await screen.findByTestId("record-error-summary");
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(summary).toHaveFocus();
  });
});
