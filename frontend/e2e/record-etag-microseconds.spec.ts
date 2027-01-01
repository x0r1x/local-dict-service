import { expect, test, type Page } from "./fixtures";
import {
  clickRowAction,
  createDictionary,
  login,
  openCreatePanel,
  openDictionary,
  uniqueName,
} from "./helpers";

type RecordListBody = {
  items: { sku?: string; valid_from_dttm?: string }[];
  record_keys?: string[];
  record_etags?: Record<string, string>;
};

type SnapshotRow = {
  snapshot_id: string;
  is_current: boolean;
};

async function adminToken() {
  const body = new URLSearchParams({
    grant_type: "password",
    client_id: "dict-e2e",
    client_secret: "dict-e2e-secret",
    username: "admin",
    password: "admin",
  });
  const response = await fetch(
    "http://localhost:8081/realms/dictionaries/protocol/openid-connect/token",
    { method: "POST", body },
  );
  const payload = (await response.json()) as { access_token: string };
  return payload.access_token;
}

async function listRecords(name: string) {
  const token = await adminToken();
  const response = await fetch(
    `http://localhost:8080/api/v1/dictionaries/${name}/records?page=1&page_size=10`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  expect(response.ok).toBeTruthy();
  return (await response.json()) as RecordListBody;
}

async function currentSnapshotId(name: string) {
  const token = await adminToken();
  const response = await fetch(
    `http://localhost:8080/api/v1/dictionaries/${name}/snapshots`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  expect(response.ok).toBeTruthy();
  const snapshots = (await response.json()) as SnapshotRow[];
  const current = snapshots.find((item) => item.is_current) ?? snapshots[0];
  expect(current?.snapshot_id).toBeTruthy();
  return current.snapshot_id;
}

async function rollbackIfMoved(name: string, snapshotId: string) {
  const token = await adminToken();
  const current = await currentSnapshotId(name);
  if (current === snapshotId) return;
  const dictionary = await fetch(
    `http://localhost:8080/api/v1/dictionaries/${name}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const etag = dictionary.headers.get("ETag");
  expect(etag).toBeTruthy();
  const response = await fetch(
    `http://localhost:8080/api/v1/dictionaries/${name}/rollback`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "If-Match": etag ?? "",
      },
      body: JSON.stringify({
        snapshot_id: snapshotId,
        comment: "вернуть демо после проверки ETag",
      }),
    },
  );
  expect(response.ok).toBeTruthy();
}

async function serveBackendKeysOnly(page: Page, name: string) {
  await page.route(
    `**/api/v1/dictionaries/${name}/records?**`,
    async (route) => {
      if (route.request().method() !== "GET") {
        await route.continue();
        return;
      }
      const response = await route.fetch();
      const body = (await response.json()) as RecordListBody;
      const record_keys = body.items.map((_, index) => `backend-key-${index}`);
      const record_etags: Record<string, string> = {};
      body.items.forEach((_, index) => {
        const source = body.record_keys?.[index];
        const etag = source ? body.record_etags?.[source] : undefined;
        if (etag) record_etags[record_keys[index]] = etag;
      });
      await route.fulfill({
        response,
        json: { ...body, record_keys, record_etags },
      });
    },
  );
}

async function saveEditedTitle(
  page: Page,
  field: "name" | "title",
  value: string,
  effectiveAt?: string,
) {
  await clickRowAction(page, "record-edit");
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await page.getByTestId(`field-${field}`).fill(value);
  if (effectiveAt) {
    await page.getByTestId("effective-at").fill(effectiveAt);
  }
  await page.getByTestId("record-save").click();
}

test("правка SCD1 сохраняется с ETag записи", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_etag_scd1");
  await createDictionary(page, { name, historized: false });
  await serveBackendKeysOnly(page, name);
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("S-1");
  await page.getByTestId("field-name").fill("Первая");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("Первая");
  const body = await listRecords(name);
  expect(body.record_keys, "backend отдаёт канонические ключи").toEqual([
    '["S-1"]',
  ]);
  await saveEditedTitle(page, "name", "Исправленная");
  await expect(page.getByTestId("records-table")).toContainText("Исправленная");
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
});

test("правка демо-справочника Товары сохраняется", async ({ page }) => {
  await login(page, "admin", "admin");
  const snapshotId = await currentSnapshotId("products");
  try {
    await serveBackendKeysOnly(page, "products");
    await openDictionary(page, "products");
    await expect(page.getByTestId("records-table")).toContainText("Ставка 4");
    const body = await listRecords("products");
    const current = body.items.find((item) => item.sku === "A-1");
    expect(current?.valid_from_dttm).toMatch(/123456/);
    expect(body.record_keys, "backend отдаёт канонические ключи").toBeTruthy();
    const key = body.record_keys?.find((item) => item.includes("A-1"));
    expect(key).toMatch(/123456/);
    expect(key).not.toMatch(/123Z/);
    expect(body.record_etags?.[key ?? ""]).toBeTruthy();

    await saveEditedTitle(page, "title", "Ставка 4 правка", "11.06.2024 00:00");
    await expect(page.getByTestId("record-error-summary")).toHaveCount(0);
    await expect(page.getByTestId("records-table")).toContainText(
      "Ставка 4 правка",
    );
    await expect(page.getByTestId("record-panel")).toHaveCount(0);

    await saveEditedTitle(page, "title", "Ставка 4", "12.06.2024 00:00");
    await expect(page.getByTestId("records-table")).toContainText("Ставка 4");
  } finally {
    await rollbackIfMoved("products", snapshotId);
  }
});

test("параллельная правка Товары показывает 412", async ({ browser }) => {
  const snapshotId = await currentSnapshotId("products");
  const first = await browser.newPage();
  const second = await browser.newPage();
  try {
    await login(first, "admin", "admin");
    await login(second, "admin", "admin");
    await serveBackendKeysOnly(first, "products");
    await serveBackendKeysOnly(second, "products");
    await openDictionary(first, "products");
    await openDictionary(second, "products");
    await expect(first.getByTestId("records-table")).toContainText("Ставка 4");
    const body = await listRecords("products");
    const key = body.record_keys?.find((item) => item.includes("A-1"));
    expect(body.record_keys, "backend отдаёт канонические ключи").toBeTruthy();
    expect(key).toMatch(/123456/);
    await clickRowAction(first, "record-edit");
    await clickRowAction(second, "record-edit");
    await first.getByTestId("field-title").fill("Ставка 4-A");
    await first.getByTestId("effective-at").fill("11.06.2024 01:00");
    await second.getByTestId("field-title").fill("Ставка 4-B");
    await second.getByTestId("effective-at").fill("11.06.2024 02:00");
    await first.getByTestId("record-save").click();
    await expect(first.getByTestId("records-table")).toContainText(
      "Ставка 4-A",
    );
    await second.getByTestId("record-save").click();
    await expect(second.getByTestId("record-error-summary")).toContainText(
      "Данные устарели: справочник уже изменён. Обновите страницу и повторите действие.",
    );
  } finally {
    await first.close();
    await second.close();
    await rollbackIfMoved("products", snapshotId);
  }
});

test("сохранение без ETag записи не уходит PUT без If-Match", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_etag_missing");
  await createDictionary(page, { name, historized: false });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("M-1");
  await page.getByTestId("field-name").fill("Без ключа");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("M-1");

  const puts: { ifMatch: string | null }[] = [];
  await page.route(
    `**/api/v1/dictionaries/${name}/records?**`,
    async (route) => {
      if (route.request().method() !== "GET") {
        await route.continue();
        return;
      }
      const response = await route.fetch();
      const body = (await response.json()) as RecordListBody;
      await route.fulfill({
        response,
        json: {
          ...body,
          record_etags: {},
          record_keys: body.record_keys ?? [],
        },
      });
    },
  );
  await page.route(`**/api/v1/dictionaries/${name}/records`, async (route) => {
    if (route.request().method() === "PUT") {
      puts.push({ ifMatch: route.request().headers()["if-match"] ?? null });
    }
    await route.continue();
  });

  await page.reload();
  await expect(page.getByTestId("app-shell")).toBeVisible();
  await openDictionary(page, name);
  await expect(page.getByTestId("records-table")).toContainText("M-1");

  await clickRowAction(page, "record-edit");
  await page.getByTestId("field-name").fill("Правка без ключа");
  const putSeen = page.waitForRequest(
    (item) =>
      item.method() === "PUT" &&
      item.url().includes(`/api/v1/dictionaries/${name}/records`),
    { timeout: 10_000 },
  );
  await page.getByTestId("record-save").click();
  const put = await putSeen.catch(() => null);
  expect(
    puts.filter((item) => !item.ifMatch),
    "молчаливый PUT без If-Match",
  ).toEqual([]);
  if (put) {
    expect(
      put.headers()["if-match"],
      "PUT без If-Match не должен уходить",
    ).toBeTruthy();
  } else {
    const summary = page.getByTestId("record-error-summary");
    await expect(summary).toBeVisible();
    await expect(summary).not.toHaveText("");
  }
  await expect(page.getByTestId("record-panel")).toBeVisible();
});
