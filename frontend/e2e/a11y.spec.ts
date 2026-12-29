import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { login, openDictionary } from "./helpers";

async function contrastRatio(page: Page) {
  return page.evaluate(() => {
    const parse = (value: string) =>
      (value.match(/\d+/g) || ["0", "0", "0"]).slice(0, 3).map(Number);
    const channel = (value: number) => {
      const scaled = value / 255;
      return scaled <= 0.03928
        ? scaled / 12.92
        : ((scaled + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (rgb: number[]) =>
      0.2126 * channel(rgb[0]) +
      0.7152 * channel(rgb[1]) +
      0.0722 * channel(rgb[2]);
    const style = getComputedStyle(document.body);
    const foreground = luminance(parse(style.color));
    const background = luminance(parse(style.backgroundColor));
    const lighter = Math.max(foreground, background);
    const darker = Math.min(foreground, background);
    return (lighter + 0.05) / (darker + 0.05);
  });
}

async function expectNoCriticalAxe(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  const serious = results.violations.filter((item) =>
    ["critical", "serious"].includes(item.impact || ""),
  );
  expect(serious, JSON.stringify(serious, null, 2)).toEqual([]);
}

test("тёмная тема читаема на основных экранах, axe без critical и serious", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await page.getByTestId("theme-dark").click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await openDictionary(page, "countries");
  expect(await contrastRatio(page)).toBeGreaterThan(4.5);
  await expectNoCriticalAxe(page);

  await page.getByTestId("tab-schema").click();
  expect(await contrastRatio(page)).toBeGreaterThan(4.5);
  await expectNoCriticalAxe(page);

  await page.getByTestId("tab-import").click();
  expect(await contrastRatio(page)).toBeGreaterThan(4.5);
  await expectNoCriticalAxe(page);

  await page.getByTestId("tab-history").click();
  expect(await contrastRatio(page)).toBeGreaterThan(4.5);
  await expectNoCriticalAxe(page);

  await page.getByTestId("create-dictionary").click();
  await expect(page.getByTestId("dict-name")).toBeVisible();
  expect(await contrastRatio(page)).toBeGreaterThan(4.5);
  await expectNoCriticalAxe(page);
  await page.getByTestId("theme-ops").click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
});

test("диалоги закрываются по Escape и удерживают фокус", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await page.getByTestId("record-delete").first().click();
  await expect(page.getByTestId("confirm-cancel")).toBeVisible();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  const inside = await page.evaluate(() => {
    const dialog = document.querySelector('[data-slot="alert-dialog-content"]');
    return Boolean(dialog && dialog.contains(document.activeElement));
  });
  expect(inside).toBeTruthy();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("confirm-cancel")).toHaveCount(0);
  await expect(page.getByTestId("records-table")).toContainText("AM");

  await page.getByTestId("record-versions").count();
  await openDictionary(page, "products");
  await page.getByTestId("record-versions").first().click();
  await expect(page.getByTestId("record-history")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("record-history")).toHaveCount(0);
});

test("узкий экран показывает список и таблицу", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  await expect(page.getByTestId("dict-link-countries")).toBeVisible();
  await openDictionary(page, "countries");
  await expect(page.getByTestId("records-table")).toBeVisible();
  await expect(page.getByTestId("record-search")).toBeVisible();
  await page.getByTestId("theme-dark").click();
  await expect(page.locator("html")).toHaveClass(/dark/);
});
