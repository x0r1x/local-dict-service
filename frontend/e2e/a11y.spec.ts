import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./fixtures";
import {
  clickRowAction,
  login,
  openDictionary,
  waitForSettledUi,
} from "./helpers";

async function contrastOf(page: Page, selector: string) {
  return page
    .locator(selector)
    .first()
    .evaluate((node) => {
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
      const style = getComputedStyle(node);
      let backgroundColor = style.backgroundColor;
      let parent = node.parentElement;
      while (
        parent &&
        (backgroundColor === "rgba(0, 0, 0, 0)" ||
          backgroundColor === "transparent")
      ) {
        backgroundColor = getComputedStyle(parent).backgroundColor;
        parent = parent.parentElement;
      }
      const foreground = luminance(parse(style.color));
      const background = luminance(parse(backgroundColor));
      const lighter = Math.max(foreground, background);
      const darker = Math.min(foreground, background);
      return (lighter + 0.05) / (darker + 0.05);
    });
}

async function expectReadable(page: Page) {
  expect(await contrastOf(page, "body")).toBeGreaterThan(4.5);
  expect(
    await contrastOf(page, '[data-testid="create-dictionary"]'),
  ).toBeGreaterThan(4.5);
  await page.getByTestId("record-actions").first().click();
  expect(
    await contrastOf(page, '[data-testid="record-delete"]'),
  ).toBeGreaterThan(4.5);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("record-edit")).toHaveCount(0);
  expect(await contrastOf(page, ".text-muted-foreground")).toBeGreaterThan(4.5);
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

async function checkTheme(page: Page, theme: "ops" | "dark") {
  await page.getByTestId(theme === "dark" ? "theme-dark" : "theme-ops").click();
  if (theme === "dark") await expect(page.locator("html")).toHaveClass(/dark/);
  else await expect(page.locator("html")).not.toHaveClass(/dark/);
  await openDictionary(page, "countries");
  await expectReadable(page);
  await expectNoCriticalAxe(page);
  await page.getByTestId("tab-schema").click();
  await expectNoCriticalAxe(page);
  await page.getByTestId("tab-import").click();
  await expectNoCriticalAxe(page);
  await page.getByTestId("tab-history").click();
  await expectNoCriticalAxe(page);
  await page.getByTestId("create-dictionary").click();
  await expect(page.getByTestId("dict-name")).toBeVisible();
  await expectNoCriticalAxe(page);
  await page.getByTestId("create-cancel").click();
}

test("обе темы читаемы, axe без critical и serious", async ({ page }) => {
  await login(page, "admin", "admin");
  await checkTheme(page, "ops");
  await checkTheme(page, "dark");
});

test("диалоги закрываются по Escape и удерживают фокус", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await clickRowAction(page, "record-delete");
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

  await openDictionary(page, "products");
  await clickRowAction(page, "record-versions");
  await expect(page.getByTestId("record-history")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("record-history")).toHaveCount(0);
});

test("узкий экран показывает список и таблицу", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  await expect(page.getByTestId("catalog-menu")).toBeVisible();
  await expect(page.getByTestId("dict-link-countries")).toBeHidden();
  await openDictionary(page, "countries");
  await expect(page.getByTestId("records-table")).toBeVisible();
  await expect(page.getByTestId("record-search")).toBeVisible();
  await page.getByTestId("theme-dark").click();
  await expect(page.locator("html")).toHaveClass(/dark/);
});
