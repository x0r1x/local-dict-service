import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./fixtures";
import { formatBusinessMoment } from "../src/shared/lib/datetime";
import {
  chooseTheme,
  createDictionary,
  login,
  openCreatePanel,
  openDictionary,
  uniqueName,
  waitForSettledUi,
} from "./helpers";

const REASON = "Недоступно: открыт старый снимок, только чтение";
const ZONE = "Europe/Moscow";

type SnapshotRow = {
  snapshot_id: string;
  timestamp: string;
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

async function listSnapshots(name: string) {
  const token = await adminToken();
  const response = await fetch(
    `http://localhost:8080/api/v1/dictionaries/${name}/snapshots`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  expect(response.ok).toBeTruthy();
  return (await response.json()) as SnapshotRow[];
}

async function seedDictionary(page: Page, historized = false) {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_snapban");
  await createDictionary(page, { name, historized });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("S-1");
  await page.getByTestId("field-name").fill("Снимок");
  if (historized) {
    await page.getByTestId("effective-at").fill("10.06.2024 08:00");
  }
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("S-1");
  return name;
}

async function openSnapshot(page: Page, name: string) {
  const opened = page.waitForRequest(
    (request) =>
      request.method() === "GET" &&
      request.url().includes(`/api/v1/dictionaries/${name}/records`) &&
      request.url().includes("snapshot_id="),
  );
  await page.getByTestId("tab-history").click();
  await expect(page.getByTestId("snapshot-open").first()).toBeVisible();
  await page.getByTestId("snapshot-open").first().click();
  const request = await opened;
  const snapshotId = new URL(request.url()).searchParams.get("snapshot_id");
  expect(snapshotId).toBeTruthy();
  const snapshots = await listSnapshots(name);
  const snapshot = snapshots.find((item) => item.snapshot_id === snapshotId);
  expect(snapshot).toBeTruthy();
  await expect(page.getByTestId("records-table")).toBeVisible();
  return snapshot as SnapshotRow;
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

async function expectLockedAction(page: Page, testId: string, action: string) {
  const control = page.getByTestId(testId).first();
  await expect(control).toBeDisabled();
  const group = control.locator("xpath=ancestor::*[@role='group'][1]");
  await expect(group).toHaveAttribute("role", "group");
  await expect(group).toHaveAttribute("aria-label", action);
  const describedBy = await group.getAttribute("aria-describedby");
  expect(describedBy).toBeTruthy();
  await expect(page.locator(`[id="${describedBy}"]`)).toHaveText(REASON);
  await group.focus();
  const tooltip = page.getByRole("tooltip");
  await expect(tooltip).toContainText(REASON);
  await expect(tooltip).not.toHaveCSS("pointer-events", "none");
  await page.keyboard.press("Escape");
  await expect(tooltip).toHaveCount(0);
  await expect(group).toBeFocused();
}

test("плашка берёт дату из timestamp и оставляет причину 016", async ({
  page,
}) => {
  const name = await seedDictionary(page);
  await page.getByTestId("tab-history").click();
  await expect(page.getByTestId("snapshot-open").first()).toBeVisible();
  let bannerFetches = 0;
  await page.route(
    new RegExp(`/api/v1/dictionaries/${name}/snapshots`),
    async (route) => {
      bannerFetches += 1;
      await route.continue();
    },
  );
  const snapshot = await openSnapshot(page, name);
  expect(bannerFetches).toBeGreaterThan(0);
  const title = `Открыт снимок от ${formatBusinessMoment(snapshot.timestamp, ZONE)} (${ZONE})`;
  await expect(page.getByTestId("snapshot-banner")).toHaveAttribute(
    "role",
    "status",
  );
  await expect(page.getByTestId("snapshot-banner")).toHaveAttribute(
    "aria-atomic",
    "true",
  );
  await expect(page.getByTestId("snapshot-banner-title")).toHaveText(title);
  await expect(page.getByTestId("snapshot-banner")).toContainText(
    "Только чтение: добавление, изменение, удаление и импорт недоступны.",
  );
  await expect(page.locator("#snapshot-readonly")).toHaveText(
    "Открыт снимок. Добавление записей недоступно.",
  );
  await expect(page.getByTestId("add-record")).toBeDisabled();
  await expect(page.getByTestId("add-record")).toHaveAttribute(
    "aria-describedby",
    "snapshot-readonly",
  );
  await page.getByTestId("add-record").click({ force: true });
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await page.getByTestId("record-search").fill("S-1");
  await page.getByTestId("record-search").press("Enter");
  await expect(page.getByTestId("records-table")).toContainText("S-1");
  await expect(page.getByTestId("export-csv")).toBeEnabled();
  await expect(page.getByTestId("export-xlsx")).toBeEnabled();
});

test("подсказка добавления открывается с клавиатуры и по наведению", async ({
  page,
}) => {
  const name = await seedDictionary(page);
  await openSnapshot(page, name);
  await expectLockedAction(page, "add-record", "Добавить запись");
  const group = page.getByRole("group", { name: "Добавить запись" });
  await group.hover();
  const tooltip = page.getByRole("tooltip");
  await expect(tooltip).toContainText(REASON);
  const box = await tooltip.boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.move(
    (box as { x: number; width: number }).x + 4,
    (box as { y: number; height: number }).y + 4,
  );
  await expect(tooltip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tooltip).toHaveCount(0);
  await expect(group).toBeFocused();
});

test("кнопка текущей версии возвращает запись и фокус на add-record", async ({
  page,
}) => {
  const name = await seedDictionary(page);
  await openSnapshot(page, name);
  await expect(page.getByTestId("snapshot-banner-current")).toBeVisible();
  await page.getByTestId("snapshot-banner-current").click();
  await expect(page.getByTestId("snapshot-banner")).toHaveCount(0);
  await expect(page.locator("#snapshot-readonly")).toHaveCount(0);
  await expect(page.getByTestId("add-record")).toBeEnabled();
  await expect(page.getByTestId("add-record")).toBeFocused();
  await expect(page.getByTestId("tab-records")).not.toBeFocused();
  await page.getByTestId("add-record").click();
  await expect(page.getByTestId("record-panel")).toBeVisible();
});

test("viewer после выхода из снимка получает фокус на tab-records", async ({
  page,
}) => {
  const name = await seedDictionary(page);
  await login(page, "viewer", "viewer");
  await openDictionary(page, name);
  await openSnapshot(page, name);
  await expect(page.getByTestId("snapshot-banner")).toBeVisible();
  await expect(page.getByTestId("viewer-readonly")).toHaveText(
    "Просмотр, поиск и выгрузка доступны. Изменение записей недоступно.",
  );
  await expect(page.getByTestId("add-record")).toBeDisabled();
  await expect(page.getByTestId("add-record")).toHaveAttribute(
    "aria-describedby",
    "viewer-readonly",
  );
  await expect(page.locator("#snapshot-readonly")).toHaveText(
    "Открыт снимок. Добавление записей недоступно.",
  );
  await page.getByTestId("snapshot-banner-current").click();
  await expect(page.getByTestId("snapshot-banner")).toHaveCount(0);
  await expect(page.getByTestId("tab-records")).toBeFocused();
  await expect(page.getByTestId("add-record")).not.toBeFocused();
  await expect(page.getByTestId("add-record")).toBeDisabled();
});

test("на 390 плашка держит кнопку внутри и не уезжает за край", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const name = await seedDictionary(page);
  await openSnapshot(page, name);
  const banner = page.getByTestId("snapshot-banner");
  const button = page.getByTestId("snapshot-banner-current");
  await expect(banner).toBeVisible();
  await expect(button).toHaveText("К текущей версии");
  const bannerBox = await banner.boundingBox();
  const buttonBox = await button.boundingBox();
  expect(bannerBox).toBeTruthy();
  expect(buttonBox).toBeTruthy();
  const bannerRect = bannerBox as {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  const buttonRect = buttonBox as {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  expect(bannerRect.x + bannerRect.width).toBeLessThanOrEqual(390);
  expect(buttonRect.x).toBeGreaterThanOrEqual(bannerRect.x);
  expect(buttonRect.x + buttonRect.width).toBeLessThanOrEqual(
    bannerRect.x + bannerRect.width + 1,
  );
  expect(buttonRect.y + buttonRect.height).toBeLessThanOrEqual(
    bannerRect.y + bannerRect.height + 1,
  );
  await expect(page.getByTestId("record-search")).toBeVisible();
  await expect(page.getByTestId("export-xlsx")).toBeVisible();
});

test("обрыв списка снимков и пустой список оставляют плашку без даты", async ({
  page,
}) => {
  const name = await seedDictionary(page);
  await page.getByTestId("tab-history").click();
  await expect(page.getByTestId("snapshot-open").first()).toBeVisible();
  let mode: "abort" | "empty" = "abort";
  await page.route(
    new RegExp(`/api/v1/dictionaries/${name}/snapshots`),
    async (route) => {
      if (mode === "abort") {
        await route.abort();
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: "[]",
      });
    },
  );
  await page.getByTestId("snapshot-open").first().click();
  await expect(page.getByTestId("snapshot-banner-title")).toHaveText(
    `Открыт снимок (${ZONE})`,
  );
  await page.getByTestId("snapshot-banner-current").click();
  mode = "empty";
  await page.getByTestId("tab-history").click();
  await page.getByTestId("snapshot-open").first().click();
  await expect(page.getByTestId("snapshot-banner-title")).toHaveText(
    `Открыт снимок (${ZONE})`,
  );
  await expect(page.getByTestId("snapshot-banner-title")).not.toContainText(
    "committed_at",
  );
});

test("смена справочника снимает плашку, схема и история её не дублируют", async ({
  page,
}) => {
  const name = await seedDictionary(page, true);
  await openSnapshot(page, name);
  await expect(page.getByTestId("snapshot-banner")).toBeVisible();
  await page.getByTestId("tab-schema").click();
  await expect(page.getByTestId("snapshot-banner")).toHaveCount(0);
  await expectLockedAction(page, "save-schema", "Сохранить схему");
  await expectLockedAction(page, "schema-reset", "Сбросить");
  await page.getByTestId("tab-history").click();
  await expect(page.getByTestId("snapshot-banner")).toHaveCount(0);
  await expectLockedAction(page, "snapshot-rollback", "Откатить");
  await openDictionary(page, "countries");
  await expect(page.getByTestId("snapshot-banner")).toHaveCount(0);
  await expect(page.locator("#snapshot-readonly")).toHaveCount(0);
  await expect(page.getByTestId("add-record")).toBeEnabled();
});

test("вкладка импорта в снимке не переключается и даёт подсказку с клавиатуры", async ({
  page,
}) => {
  const name = await seedDictionary(page);
  await openSnapshot(page, name);
  const tab = page.getByTestId("tab-import");
  await expect(tab).toHaveAttribute("aria-disabled", "true");
  const nativeDisabled = await tab.evaluate(
    (node) => (node as HTMLButtonElement).disabled,
  );
  expect(nativeDisabled).toBe(false);
  const describedBy = await tab.getAttribute("aria-describedby");
  expect(describedBy).toBeTruthy();
  await expect(page.locator(`[id="${describedBy}"]`)).toContainText(REASON);
  await expect(tab.locator("xpath=ancestor::*[@role='group']")).toHaveCount(0);
  await tab.focus();
  await expect(page.getByRole("tooltip")).toContainText(REASON);
  await tab.click({ force: true });
  await expect(page.getByTestId("tab-records")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByTestId("tab-import")).toHaveAttribute(
    "aria-selected",
    "false",
  );
});

test("запись в снимке закрыта обёрткой, а не одним title", async ({ page }) => {
  const name = await seedDictionary(page);
  await openSnapshot(page, name);
  await expectLockedAction(page, "page-import", "Импорт");
  await expectLockedAction(page, "delete-dictionary", "Удалить таблицу");
  await page.getByTestId("select-record-S-1").click();
  await expectLockedAction(page, "bulk-delete", "Удалить выбранные");
  await page.keyboard.press("Escape");
  await page.getByTestId("record-actions").click();
  await expectLockedAction(page, "record-edit", "Изменить");
  await expectLockedAction(page, "record-delete", "Удалить");
  const edit = page.getByTestId("record-edit");
  await expect(edit).not.toHaveAttribute("title", REASON);
  await expect(page.getByTestId("add-record")).toHaveAttribute("disabled", "");
});

test("фокус после выхода не уходит на вкладку, пока add-record доступна", async ({
  page,
}) => {
  const name = await seedDictionary(page);
  await openSnapshot(page, name);
  await expect(page.getByTestId("snapshot-banner-current")).toBeVisible();
  await page.getByTestId("snapshot-banner-current").click();
  await expect(page.getByTestId("add-record")).toBeEnabled();
  await expect(page.getByTestId("add-record")).toBeFocused();
  const focusedRecords = await page
    .getByTestId("tab-records")
    .evaluate((node) => node === document.activeElement);
  expect(focusedRecords).toBe(false);
});

test("плашка проходит axe в обеих темах на 1440 и 390", async ({ page }) => {
  const name = await seedDictionary(page);
  await openSnapshot(page, name);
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
      await expect(page.getByTestId("snapshot-banner")).toBeVisible();
      await expect(page.getByTestId("snapshot-banner-title")).toContainText(
        ZONE,
      );
      await expectNoCriticalAxe(page);
    }
  }
});
