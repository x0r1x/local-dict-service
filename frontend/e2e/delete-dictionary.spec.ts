import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./fixtures";
import {
  chooseTheme,
  clickRowAction,
  confirmDeleteDictionary,
  createDictionary,
  createSnapshotlessDictionary,
  login,
  openCreatePanel,
  openDictionary,
  uniqueName,
  waitForSettledUi,
} from "./helpers";

type SnapshotRow = {
  snapshot_id: string;
  parent_id: string | null;
  timestamp: string;
  operation: string;
  author: string;
  comment: string;
  summary: Record<string, string>;
  is_current: boolean;
};

type DictionaryRow = {
  name: string;
  title: string;
  record_count?: number | null;
};

function dictionaryGet(name: string) {
  return new RegExp(`/api/v1/dictionaries/${name}$`);
}

function snapshotsGet(name: string) {
  return new RegExp(`/api/v1/dictionaries/${name}/snapshots`);
}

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

async function getDictionary(name: string) {
  const token = await adminToken();
  const response = await fetch(
    `http://localhost:8080/api/v1/dictionaries/${name}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  expect(response.ok).toBeTruthy();
  return (await response.json()) as DictionaryRow;
}

async function listSnapshots(name: string) {
  const token = await adminToken();
  const response = await fetch(
    `http://localhost:8080/api/v1/dictionaries/${name}/snapshots`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  expect(response.ok).toBeTruthy();
  return (await response.json()) as SnapshotRow[];
}

async function expectNoCriticalAxe(page: Page) {
  await waitForSettledUi(page);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  const serious = results.violations.filter((item) =>
    ["critical", "serious"].includes(item.impact || ""),
  );
  expect(serious, JSON.stringify(serious, null, 2)).toEqual([]);
}

async function openDeleteDialog(page: Page) {
  await page.getByTestId("delete-dictionary").click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
}

async function waitImpactReady(page: Page) {
  await expect(page.getByTestId("delete-dict-impact")).toBeVisible();
  await expect(page.getByTestId("delete-dict-impact-loading")).toHaveCount(0);
}

async function seedRecord(
  page: Page,
  options: { historized?: boolean; code?: string; name?: string } = {},
) {
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill(options.code ?? "A1");
  await page.getByTestId("field-name").fill(options.name ?? "Первая");
  if (options.historized) {
    await page.getByTestId("effective-at").fill("10.06.2024 08:00");
  }
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
}

test("после добавления записи диалог показывает 1", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_del");
  await createDictionary(page, { name, historized: false });
  let snapshotFetches = 0;
  await page.route(snapshotsGet(name), async (route) => {
    snapshotFetches += 1;
    await route.continue();
  });
  await seedRecord(page);
  await clickRowAction(page, "record-edit");
  await page.getByTestId("field-name").fill("Правка");
  await page.getByTestId("record-save").click();
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await openDeleteDialog(page);
  await expect(page.getByRole("alertdialog")).toContainText(
    `Удалить таблицу «${name}»?`,
  );
  await expect(page.getByRole("alertdialog")).toContainText(
    "Действие необратимо. Будут удалены таблица, все её записи и вся история снимков.",
  );
  await expect(
    page.getByText(`Для подтверждения введите имя таблицы ${name}`),
  ).toBeVisible();
  await waitImpactReady(page);
  await expect(page.getByTestId("delete-dict-impact")).toContainText(
    "Записей в таблице: 1",
  );
  await expect(page.getByTestId("delete-dict-impact")).toContainText(
    /Снимков истории: \d+/,
  );
  const snapshots = await listSnapshots(name);
  const visible = snapshots.filter(
    (item) => item.summary?.["dict.service"] !== "true",
  ).length;
  await expect(page.getByTestId("delete-dict-impact")).toContainText(
    `Снимков истории: ${visible}`,
  );
  expect(snapshotFetches).toBeGreaterThan(0);
  await expect(page.getByTestId("confirm-accept")).toHaveText(
    "Удалить таблицу",
  );
  await expect(page.getByTestId("confirm-accept")).toBeDisabled();
  await page.getByTestId("delete-dict-name").fill(name);
  await expect(page.getByTestId("confirm-accept")).toBeEnabled();
});

test("справочник без снимков показывает 0", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_nosnap");
  createSnapshotlessDictionary(name);
  await page.reload();
  await expect(page.getByTestId("app-shell")).toBeVisible();
  await openDictionary(page, name);
  await openDeleteDialog(page);
  await waitImpactReady(page);
  await expect(page.getByTestId("delete-dict-impact")).toContainText(
    "Записей в таблице: 0",
  );
  await expect(page.getByTestId("delete-dict-impact")).toContainText(
    "Снимков истории: 0",
  );
});

test("точное имя удаляет таблицу после свежих чисел", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_delok");
  await createDictionary(page, { name, historized: false });
  await seedRecord(page);
  await openDeleteDialog(page);
  await waitImpactReady(page);
  await expect(page.getByTestId("delete-dict-impact")).toContainText(
    "Записей в таблице: 1",
  );
  await confirmDeleteDictionary(page, name);
  await expect(page.getByTestId(`dict-link-${name}`)).toHaveCount(0);
});

test("пока числа грузятся, скелет и кнопка неактивна", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_load");
  await createDictionary(page, { name, historized: false });
  await seedRecord(page);
  await page.route(dictionaryGet(name), async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await page.route(snapshotsGet(name), async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await openDeleteDialog(page);
  await expect(page.getByTestId("delete-dict-name")).toBeVisible();
  await page.getByTestId("delete-dict-name").fill(name);
  const loading = page.getByTestId("delete-dict-impact-loading");
  await expect(loading).toBeVisible();
  await expect(loading).toHaveAttribute("role", "status");
  await expect(loading).toHaveText("Загрузка…");
  await expect(page.getByTestId("delete-dict-impact")).not.toContainText(
    "Записей в таблице: 0",
  );
  await expect(page.getByTestId("confirm-accept")).toBeDisabled();
  await waitImpactReady(page);
  await expect(page.getByTestId("delete-dict-impact")).toContainText(
    "Записей в таблице: 1",
  );
  await expect(page.getByTestId("confirm-accept")).toBeEnabled();
});

test("задержка отдельно на getDictionary и listSnapshots держит кнопку", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_delay");
  await createDictionary(page, { name, historized: false });
  await page.route(dictionaryGet(name), async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.continue();
  });
  await openDeleteDialog(page);
  await expect(page.getByTestId("delete-dict-name")).toBeVisible();
  await page.getByTestId("delete-dict-name").fill(name);
  await expect(page.getByTestId("delete-dict-impact-loading")).toBeVisible();
  await expect(page.getByTestId("confirm-accept")).toBeDisabled();
  await waitImpactReady(page);
  await expect(page.getByTestId("confirm-accept")).toBeEnabled();
  await page.getByTestId("confirm-cancel").click();
  await page.unroute(dictionaryGet(name));
  await page.route(snapshotsGet(name), async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.continue();
  });
  await openDeleteDialog(page);
  await expect(page.getByTestId("delete-dict-name")).toBeVisible();
  await page.getByTestId("delete-dict-name").fill(name);
  await expect(page.getByTestId("delete-dict-impact-loading")).toBeVisible();
  await expect(page.getByTestId("confirm-accept")).toBeDisabled();
  await waitImpactReady(page);
  await expect(page.getByTestId("confirm-accept")).toBeEnabled();
});

test("ошибка одного запроса оставляет число второго", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_partial");
  await createDictionary(page, { name, historized: false });
  await seedRecord(page);
  const snapshots = await listSnapshots(name);
  const visible = snapshots.filter(
    (item) => item.summary?.["dict.service"] !== "true",
  ).length;
  await page.route(dictionaryGet(name), (route) => route.abort());
  await openDeleteDialog(page);
  await waitImpactReady(page);
  await expect(page.getByTestId("delete-dict-impact")).toContainText(
    "Записей в таблице: нет данных",
  );
  await expect(page.getByTestId("delete-dict-impact")).toContainText(
    `Снимков истории: ${visible}`,
  );
  await expect(page.getByTestId("delete-dict-impact")).not.toContainText(
    "Записей в таблице: 0",
  );
  await page.getByTestId("delete-dict-name").fill(name);
  await expect(page.getByTestId("confirm-accept")).toBeEnabled();
  await page.getByTestId("confirm-cancel").click();
  await page.unroute(dictionaryGet(name));
  await page.route(snapshotsGet(name), (route) => route.abort());
  await openDeleteDialog(page);
  await waitImpactReady(page);
  await expect(page.getByTestId("delete-dict-impact")).toContainText(
    "Записей в таблице: 1",
  );
  await expect(page.getByTestId("delete-dict-impact")).toContainText(
    "Снимков истории: нет данных",
  );
  await expect(page.getByTestId("delete-dict-impact")).not.toContainText(
    "Снимков истории: 0",
  );
  await page.getByTestId("delete-dict-name").fill(name);
  await expect(page.getByTestId("confirm-accept")).toBeEnabled();
});

test("пустой record_count показывает нет данных и не подменяет нулём", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_nodata");
  await createDictionary(page, { name, historized: false });
  await page.route(dictionaryGet(name), async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as DictionaryRow;
    body.record_count = null;
    await route.fulfill({ response, json: body });
  });
  await openDeleteDialog(page);
  await waitImpactReady(page);
  await expect(page.getByTestId("delete-dict-impact")).toContainText(
    "Записей в таблице: нет данных",
  );
  await expect(page.getByTestId("delete-dict-impact")).not.toContainText(
    "Записей в таблице: 0",
  );
  await page.getByTestId("delete-dict-name").fill(name);
  await expect(page.getByTestId("confirm-accept")).toBeEnabled();
});

test("SCD2 показывает текущие записи, а не версии", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_scd2del");
  await createDictionary(page, { name, historized: true });
  await seedRecord(page, { historized: true, code: "S-1", name: "Первая" });
  await clickRowAction(page, "record-edit");
  await page.getByTestId("field-name").fill("Вторая");
  await page.getByTestId("effective-at").fill("10.06.2024 12:00");
  await page.getByTestId("record-save").click();
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  const dictionary = await getDictionary(name);
  expect(dictionary.record_count).toBe(1);
  await openDeleteDialog(page);
  await waitImpactReady(page);
  await expect(page.getByTestId("delete-dict-impact")).toContainText(
    "Записей в таблице: 1",
  );
  await expect(page.getByTestId("delete-dict-impact")).not.toContainText(
    "Записей в таблице: 2",
  );
});

test("повторное открытие игнорирует опоздавший ответ", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_stale");
  await createDictionary(page, { name, historized: false });
  let dictionaryCalls = 0;
  await page.route(dictionaryGet(name), async (route) => {
    dictionaryCalls += 1;
    if (dictionaryCalls === 1) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const response = await route.fetch();
      const body = (await response.json()) as DictionaryRow;
      body.record_count = 99;
      await route.fulfill({ response, json: body });
      return;
    }
    await route.continue();
  });
  await openDeleteDialog(page);
  await expect(page.getByTestId("delete-dict-impact-loading")).toBeVisible();
  await page.getByTestId("confirm-cancel").click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await openDeleteDialog(page);
  await waitImpactReady(page);
  await expect(page.getByTestId("delete-dict-impact")).toContainText(
    "Записей в таблице: 0",
  );
  await page.waitForTimeout(2200);
  await expect(page.getByTestId("delete-dict-impact")).toContainText(
    "Записей в таблице: 0",
  );
  await expect(page.getByTestId("delete-dict-impact")).not.toContainText(
    "Записей в таблице: 99",
  );
});

test("частичное имя, пробел и другой регистр не включают кнопку", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_name");
  await createDictionary(page, { name, historized: false });
  await openDeleteDialog(page);
  await waitImpactReady(page);
  const field = page.getByTestId("delete-dict-name");
  await field.fill(name.slice(0, -1));
  await expect(page.getByTestId("confirm-accept")).toBeDisabled();
  await field.fill(`${name} `);
  await expect(page.getByTestId("confirm-accept")).toBeDisabled();
  await field.fill(name.toUpperCase());
  await expect(page.getByTestId("confirm-accept")).toBeDisabled();
  await field.fill(name);
  await expect(page.getByTestId("confirm-accept")).toBeEnabled();
});

test("старый диалог без поля имени не проходит", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_old");
  await createDictionary(page, { name, historized: false });
  await openDeleteDialog(page);
  await expect(page.getByTestId("delete-dict-name")).toBeVisible();
  await expect(page.getByTestId("delete-dict-impact")).toBeVisible();
  await expect(page.getByTestId("confirm-accept")).toHaveText(
    "Удалить таблицу",
  );
  await expect(page.getByRole("alertdialog")).not.toContainText(
    "Таблица и её данные будут удалены.",
  );
  await expect(page.getByTestId("confirm-accept")).not.toHaveText(
    "Подтвердить",
  );
});

test("фокус, очистка поля и возврат на Удалить таблицу", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_focus");
  await createDictionary(page, { name, historized: false });
  await openDeleteDialog(page);
  await expect(page.getByTestId("confirm-cancel")).toBeFocused();
  await waitImpactReady(page);
  await page.getByTestId("delete-dict-name").fill(name);
  await page.getByTestId("confirm-cancel").click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.getByTestId("delete-dictionary")).toBeFocused();
  await openDeleteDialog(page);
  await expect(page.getByTestId("delete-dict-name")).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.getByTestId("delete-dictionary")).toBeFocused();
});

test("снимок dict.service=true не входит в счётчик", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_svc");
  await createDictionary(page, { name, historized: false });
  const snapshots = await listSnapshots(name);
  await page.route(snapshotsGet(name), async (route) => {
    const response = await route.fetch();
    const items = (await response.json()) as SnapshotRow[];
    items.push({
      snapshot_id: "service-hidden",
      parent_id: items[0]?.snapshot_id ?? null,
      timestamp: new Date().toISOString(),
      operation: "append",
      author: "admin",
      comment: "служебный",
      summary: { "dict.service": "true" },
      is_current: false,
    });
    await route.fulfill({ response, json: items });
  });
  await openDeleteDialog(page);
  await waitImpactReady(page);
  await expect(page.getByTestId("delete-dict-impact")).toContainText(
    `Снимков истории: ${snapshots.length}`,
  );
  await expect(page.getByTestId("delete-dict-impact")).not.toContainText(
    `Снимков истории: ${snapshots.length + 1}`,
  );
});

test("на 390 диалог удаления виден целиком", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  const name = uniqueName("ui_del390");
  await createDictionary(page, { name, historized: false });
  await openDeleteDialog(page);
  await waitImpactReady(page);
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText(`Удалить таблицу «${name}»?`);
  await expect(page.getByTestId("delete-dict-name")).toBeVisible();
  await expect(page.getByTestId("confirm-accept")).toBeVisible();
  await expect(page.getByTestId("confirm-cancel")).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box).toBeTruthy();
  const rect = box as { x: number; y: number; width: number; height: number };
  expect(rect.x).toBeGreaterThanOrEqual(0);
  expect(rect.x + rect.width).toBeLessThanOrEqual(390);
  await page.getByTestId("delete-dict-name").fill(name);
  await expect(page.getByTestId("confirm-accept")).toBeEnabled();
});

test("диалог удаления проходит axe в обеих темах на 1440 и 390", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_delaxe");
  await createDictionary(page, { name, historized: false });
  for (const theme of ["ops", "dark"] as const) {
    await chooseTheme(page, theme);
    if (theme === "dark") {
      await expect(page.locator("html")).toHaveClass(/dark/);
    } else {
      await expect(page.locator("html")).not.toHaveClass(/dark/);
    }
    for (const size of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(size);
      await openDeleteDialog(page);
      await waitImpactReady(page);
      await expect(page.getByTestId("delete-dict-name")).toBeVisible();
      await expectNoCriticalAxe(page);
      await page.getByTestId("confirm-cancel").click();
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
    }
  }
});
