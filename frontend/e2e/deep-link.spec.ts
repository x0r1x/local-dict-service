import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./fixtures";
import {
  chooseTheme,
  createDictionary,
  expectDictionaryTab,
  login,
  openDictionary,
  uniqueName,
  waitForSettledUi,
} from "./helpers";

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

async function bearerAfterLogin(page: Page) {
  const pending = page.waitForRequest(
    (item) =>
      item.url().includes("/api/v1/") && Boolean(item.headers().authorization),
  );
  await login(page, "admin", "admin");
  return (await pending).headers().authorization as string;
}

async function snapshotId(page: Page, token: string, name: string) {
  const origin = test.info().project.use.baseURL || "http://localhost:8080";
  const response = await page.request.get(
    `${origin}/api/v1/dictionaries/${name}/snapshots`,
    { headers: { Authorization: token } },
  );
  expect(response.ok()).toBeTruthy();
  const items = (await response.json()) as { snapshot_id: string }[];
  expect(items.length).toBeGreaterThan(0);
  return items[0].snapshot_id;
}

test("прямой заход и перезагрузка открывают глубокую ссылку Страны", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await page.goto("/dictionaries/dicts/countries/records");
  await expect(page.getByTestId("app-shell")).toBeVisible();
  await expect(page.getByTestId("page-header")).toContainText("Страны");
  await expect(page.getByTestId("records-table")).toBeVisible();
  await expectDictionaryTab(page, "countries", "records");
  await page.reload();
  await expect(page.getByTestId("page-header")).toContainText("Страны");
  await expect(page.getByTestId("records-table")).toBeVisible();
  await expectDictionaryTab(page, "countries", "records");
});

test("корень открывает первый справочник на вкладке records", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await expect(page.getByTestId("records-table")).toBeVisible();
  await expect(page).toHaveURL(
    /\/dictionaries\/[^/?#]+\/[^/?#]+\/records(?:[?#]|$)/,
  );
});

test("назад возвращает предыдущий справочник", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await openDictionary(page, "currencies");
  await expect(page.getByTestId("page-header")).toContainText("Валюты");
  await page.goBack();
  await expect(page.getByTestId("page-header")).toContainText("Страны");
  await expectDictionaryTab(page, "countries", "records");
});

test("ссылка каталога открывается в новой вкладке", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  const link = page.getByTestId("dict-link-currencies");
  await expect(link).toHaveAttribute(
    "href",
    "/dictionaries/dicts/currencies/records",
  );
  const popupPromise = page.context().waitForEvent("page");
  await link.click({ button: "middle" });
  const popup = await popupPromise;
  await popup.waitForLoadState();
  await expect(popup.getByTestId("app-shell")).toBeVisible();
  await expect(popup.getByTestId("page-header")).toContainText("Валюты");
  await expectDictionaryTab(popup, "currencies", "records");
});

test("index и неизвестная вкладка сохраняют snapshot и page", async ({
  page,
}) => {
  const token = await bearerAfterLogin(page);
  const id = await snapshotId(page, token, "countries");
  await page.goto(`/dictionaries/dicts/countries?snapshot=${id}`);
  await expect(page.getByTestId("app-shell")).toBeVisible();
  await expectDictionaryTab(page, "countries", "records");
  await expect(page).toHaveURL(new RegExp(`[?&]snapshot=${id}(?:&|$)`));
  await expect(page.getByTestId("snapshot-banner")).toBeVisible();

  await page.goto("/dictionaries/dicts/countries/other?page=2");
  await expect(page.getByTestId("records-table")).toBeVisible();
  await expectDictionaryTab(page, "countries", "records");
  await expect(page).toHaveURL(/[?&]page=2(?:&|$)/);
});

test("снимок в адресе переживает перезагрузку", async ({ page }) => {
  const token = await bearerAfterLogin(page);
  await openDictionary(page, "countries");
  await page.getByTestId("tab-history").click();
  await expectDictionaryTab(page, "countries", "history");
  await page.getByTestId("snapshot-open").first().click();
  await expect(page.getByTestId("snapshot-banner")).toBeVisible();
  await expect(page).toHaveURL(/[?&]snapshot=/);
  const snapshot = new URL(page.url()).searchParams.get("snapshot");
  expect(snapshot).toBeTruthy();
  await page.reload();
  await expect(page.getByTestId("snapshot-banner")).toBeVisible();
  expect(new URL(page.url()).searchParams.get("snapshot")).toBe(snapshot);
  const id = await snapshotId(page, token, "countries");
  await page.goto(`/dictionaries/dicts/countries/records?snapshot=${id}`);
  await expect(page.getByTestId("snapshot-banner")).toBeVisible();
  await expect(page.getByTestId("add-record")).toBeDisabled();
});

test("поиск и страница переживают перезагрузку вкладки записей", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await page.getByTestId("record-search").fill("Рос");
  await page.getByTestId("record-search").press("Enter");
  await expect(page.getByTestId("records-table")).toContainText("RU");
  await expect(page).toHaveURL(/[?&]q=/);
  await page.reload();
  await expect(page.getByTestId("record-search")).toHaveValue("Рос");
  await expect(page.getByTestId("records-table")).toContainText("RU");
  await expect(page.getByTestId("records-table")).not.toContainText("KZ");
});

test("глубокая ссылка без сессии сохраняет путь и параметры после Keycloak", async ({
  page,
}) => {
  await page.context().clearCookies();
  await page.goto("/dictionaries/dicts/countries/records?q=a&page=1");
  await page.locator("#username").fill("admin");
  await page.locator("#password").fill("admin");
  await page.locator("#kc-login").click();
  await expect(page.getByTestId("app-shell")).toBeVisible();
  await expectDictionaryTab(page, "countries", "records");
  await expect(page).toHaveURL(/[?&]q=a(?:&|$)/);
  await expect(page).toHaveURL(/[?&]page=1(?:&|$)/);
  await expect(page.getByTestId("page-header")).toContainText("Страны");
});

test("якорь #main не меняет путь справочника", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  const before = new URL(page.url());
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("skip-to-content")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).toBeFocused();
  const after = new URL(page.url());
  expect(after.pathname).toBe(before.pathname);
  expect(after.search).toBe(before.search);
  expect(after.hash).toBe("#main");
});

test("якорь #field-qty не меняет вкладку и search", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_deeplink");
  await createDictionary(page, { name, historized: false, fields: "typed" });
  await page.getByTestId("record-search").fill("a");
  await page.getByTestId("apply-filters").click();
  await expect(page).toHaveURL(/[?&]q=a(?:&|$)/);
  await page.getByTestId("add-record").click();
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await page.getByTestId("field-code").fill("A-1");
  await page.getByTestId("field-name").fill("Альфа");
  await page.getByTestId("field-qty").fill("abc");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("field-qty-error")).toContainText(
    "целое число",
  );
  const summaryLink = page.locator('a[href="#field-qty"]');
  await expect(summaryLink).toBeVisible();
  const before = new URL(page.url());
  await summaryLink.click();
  await expect(page.getByTestId("field-qty")).toBeFocused();
  const after = new URL(page.url());
  expect(after.pathname).toBe(before.pathname);
  expect(after.search).toBe(before.search);
  expect(after.hash).toBe("#field-qty");
});

test("чужая схема показывает «Справочник не найден»", async ({ page }) => {
  await login(page, "admin", "admin");
  await page.goto("/dictionaries/ops/countries/records");
  await expect(page.getByTestId("app-shell")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Справочник не найден" }),
  ).toBeVisible();
  await expect(page.getByTestId("records-table")).toHaveCount(0);
});

test("неизвестный путь API остаётся problem+json, глубокая ссылка отдаёт HTML", async ({
  page,
  request,
}) => {
  const origin = test.info().project.use.baseURL || "http://localhost:8080";
  const missingApi = await request.get(`${origin}/api/missing`, {
    headers: { Accept: "text/html" },
  });
  expect(missingApi.status()).toBe(404);
  expect(missingApi.headers()["content-type"]).toContain(
    "application/problem+json",
  );
  expect(await missingApi.text()).not.toContain('<div id="root">');

  const missingAsset = await request.get(`${origin}/assets/x.js`, {
    headers: { Accept: "*/*" },
  });
  expect(missingAsset.status()).toBe(404);
  expect(await missingAsset.text()).not.toContain('<div id="root">');

  await login(page, "admin", "admin");
  const deep = await page.request.get(
    `${origin}/dictionaries/dicts/countries/records`,
    { headers: { Accept: "text/html" } },
  );
  expect(deep.status()).toBe(200);
  expect(await deep.text()).toContain('<div id="root">');
});

test("глубокая ссылка проходима axe в обеих темах и на 390px", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await page.goto("/dictionaries/dicts/countries/records");
  await expect(page.getByTestId("records-table")).toBeVisible();
  await chooseTheme(page, "ops");
  await expectNoCriticalAxe(page);
  await chooseTheme(page, "dark");
  await expectNoCriticalAxe(page);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dictionaries/dicts/countries/records");
  await expect(page.getByTestId("records-table")).toBeVisible();
  await expect(page.getByTestId("record-search")).toBeVisible();
  await chooseTheme(page, "ops");
  await expectNoCriticalAxe(page);
  await chooseTheme(page, "dark");
  await expectNoCriticalAxe(page);

  await page.goto("/dictionaries/ops/countries/records");
  await expect(
    page.getByRole("heading", { name: "Справочник не найден" }),
  ).toBeVisible();
  await expectNoCriticalAxe(page);
});
