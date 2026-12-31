import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";
import {
  chooseTheme,
  login,
  openDictionary,
  waitForSettledUi,
} from "./helpers";

async function expectNoCriticalAxe(page: import("@playwright/test").Page) {
  await waitForSettledUi(page);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  const serious = results.violations.filter((item) =>
    ["critical", "serious"].includes(item.impact || ""),
  );
  expect(serious, JSON.stringify(serious, null, 2)).toEqual([]);
}

test("поиск каталога находит справочник по названию и имени", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await page.getByTestId("catalog-search").fill("Стран");
  await expect(page.getByTestId("dict-link-countries")).toBeVisible();
  await expect(page.getByTestId("dict-link-currencies")).toHaveCount(0);
  await page.getByTestId("catalog-search").fill("currencies");
  await expect(page.getByTestId("dict-link-currencies")).toBeVisible();
  await expect(page.getByTestId("dict-link-countries")).toHaveCount(0);
});

test("избранное сохраняется после перезагрузки и снимается повторно", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await page.getByTestId("favorite-countries").click();
  await expect(page.getByTestId("favorite-link-countries")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("app-shell")).toBeVisible();
  await expect(page.getByTestId("favorite-link-countries")).toBeVisible();
  await page.getByTestId("favorite-countries").click();
  await expect(page.getByTestId("favorite-link-countries")).toHaveCount(0);
});

test("пустой поиск каталога объясняет отсутствие совпадений", async ({
  page,
}) => {
  await login(page, "viewer", "viewer");
  await page.getByTestId("catalog-search").fill("нет-такого-справочника");
  await expect(page.getByTestId("catalog-empty")).toHaveText(
    "Справочники не найдены. Измените запрос.",
  );
  await page.getByTestId("catalog-search").fill("");
  await expect(page.getByTestId("dict-link-countries")).toBeVisible();
});

test("узкий экран открывает каталог кнопкой меню", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  await expect(page.getByTestId("records-table")).toBeVisible();
  await expect(page.getByTestId("catalog-nav")).toBeHidden();
  await page.getByTestId("catalog-menu").click();
  await expect(page.getByTestId("catalog-nav")).toBeVisible();
  await openDictionary(page, "currencies");
  await expect(page.getByTestId("catalog-nav")).toBeHidden();
  await expect(page.getByTestId("records-table")).toContainText("RUB");
});

test("открытый каталог на узком экране не отдаёт фокус скрытой странице", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  await page.getByTestId("catalog-menu").click();
  await expect(page.getByTestId("catalog-nav")).toBeVisible();
  await expect(page.locator("#main")).toHaveAttribute("inert", "");

  const hiddenIds = [
    "record-search",
    "add-record",
    "records-table",
    "record-insert",
  ];
  for (let step = 0; step < 40; step += 1) {
    await page.keyboard.press("Tab");
    const active = await page.evaluate(() => {
      const node = document.activeElement as HTMLElement | null;
      const main = document.getElementById("main");
      return {
        id: node?.id || "",
        testId: node?.getAttribute("data-testid") || "",
        inMain: Boolean(main && node && (node === main || main.contains(node))),
      };
    });
    expect(active.inMain, JSON.stringify(active)).toBeFalsy();
    expect(hiddenIds).not.toContain(active.testId);
    expect(active.id).not.toBe("main");
  }

  await page.getByTestId("skip-to-content").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).not.toBeFocused();
  await expect(page.getByTestId("record-search")).not.toBeFocused();
});

test("меню каталога закрывается по Escape и возвращает фокус", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  const menu = page.getByTestId("catalog-menu");
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await expect(menu).toHaveAttribute("aria-controls", "catalog-nav");
  await menu.click();
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("catalog-nav")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("catalog-nav")).toBeHidden();
  await expect(menu).toBeFocused();
  await expect(menu).toHaveAttribute("aria-expanded", "false");
});

test("открытый каталог на узком экране проходит axe в обеих темах", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  await page.getByTestId("catalog-menu").click();
  await expect(page.getByTestId("catalog-nav")).toBeVisible();
  await expectNoCriticalAxe(page);
  await chooseTheme(page, "dark");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect
    .poll(async () =>
      page
        .getByTestId("create-dictionary")
        .evaluate((node) => getComputedStyle(node).backgroundColor),
    )
    .toBe("rgb(30, 159, 233)");
  await expectNoCriticalAxe(page);
});

test("каталог проходит axe в обеих темах", async ({ page }) => {
  await login(page, "admin", "admin");
  await page.getByTestId("catalog-search").fill("Товар");
  await expectNoCriticalAxe(page);
  await chooseTheme(page, "dark");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect
    .poll(async () =>
      page
        .getByTestId("create-dictionary")
        .evaluate((node) => getComputedStyle(node).backgroundColor),
    )
    .toBe("rgb(30, 159, 233)");
  await expectNoCriticalAxe(page);
});

async function catalogCount(
  page: import("@playwright/test").Page,
  name: string,
) {
  const text = await page.getByTestId(`dict-link-${name}`).innerText();
  const match = text.match(/·\s*(\d+)\s*$/m);
  expect(match, text).toBeTruthy();
  return Number(match![1]);
}

async function tableCount(page: import("@playwright/test").Page) {
  const text = await page.getByTestId("page-status").innerText();
  const match = text.match(/(\d+)\s+записей/);
  expect(match, text).toBeTruthy();
  return Number(match![1]);
}

test("счётчик каталога SCD2 равен текущим записям", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "products");
  await expect(page.getByTestId("page-status")).toBeVisible();
  const current = await tableCount(page);
  const catalog = await catalogCount(page, "products");
  expect(current).toBeGreaterThan(0);
  expect(catalog).toBe(current);
  await expect(page.getByTestId("dict-link-products")).not.toContainText(
    `· ${current + 1}`,
  );
});

test("счётчик каталога SCD1 совпадает с таблицей", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await expect(page.getByTestId("page-status")).toBeVisible();
  const current = await tableCount(page);
  expect(await catalogCount(page, "countries")).toBe(current);
});

test("счётчик каталога SCD2 на 390 равен текущим записям", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  await openDictionary(page, "products");
  const current = await tableCount(page);
  await page.getByTestId("catalog-menu").click();
  await expect(page.getByTestId("catalog-nav")).toBeVisible();
  expect(await catalogCount(page, "products")).toBe(current);
});
