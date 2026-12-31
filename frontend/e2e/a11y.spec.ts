import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./fixtures";
import {
  chooseTheme,
  clickRowAction,
  createDictionary,
  login,
  openCreatePanel,
  openDictionary,
  uniqueName,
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
  await chooseTheme(page, theme);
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
  await chooseTheme(page, "dark");
  await expect(page.locator("html")).toHaveClass(/dark/);
});

async function openVersionsPanel(page: Page) {
  await openDictionary(page, "products");
  await clickRowAction(page, "record-versions");
  await expect(page.getByTestId("record-history")).toBeVisible();
}

async function tabToVersionsRegion(page: Page) {
  const region = page.getByRole("region", { name: "Версии записи" });
  await expect(region).toBeVisible();
  await expect(region).toHaveAttribute("tabindex", "0");
  for (let step = 0; step < 40; step += 1) {
    if (await region.evaluate((node) => node === document.activeElement)) {
      return region;
    }
    await page.keyboard.press("Tab");
  }
  await expect(region).toBeFocused();
  return region;
}

test("tab доходит до региона версий записи и стрелки прокручивают таблицу", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  await openVersionsPanel(page);
  const region = await tabToVersionsRegion(page);
  const before = await region.evaluate((node) => node.scrollLeft);
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(async () => region.evaluate((node) => node.scrollLeft))
    .toBeGreaterThan(before);
});

test("панель версий проходит axe в обеих темах на 1440 и 390", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  for (const size of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await openVersionsPanel(page);
    await expectNoCriticalAxe(page);
    await expect(
      page.getByRole("region", { name: "Версии записи" }),
    ).toBeVisible();
    await chooseTheme(page, "dark");
    await expect(page.locator("html")).toHaveClass(/dark/);
    await expectNoCriticalAxe(page);
    await chooseTheme(page, "ops");
    await page.keyboard.press("Escape");
  }
});

test("плашка снимка проходит axe в обеих темах на 1440 и 390", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_snapaxe");
  await createDictionary(page, { name, historized: false });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("S-1");
  await page.getByTestId("field-name").fill("Снимок");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("S-1");
  await page.getByTestId("tab-history").click();
  await page.getByTestId("snapshot-open").first().click();
  await expect(page.getByTestId("records-table")).toBeVisible();
  for (const theme of ["ops", "dark"] as const) {
    await chooseTheme(page, theme);
    for (const size of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(size);
      await expect(page.getByTestId("snapshot-banner")).toBeVisible();
      await expect(page.getByTestId("snapshot-banner")).toHaveAttribute(
        "role",
        "status",
      );
      await expectNoCriticalAxe(page);
    }
  }
});

test("контейнер версий без фокуса не проходит клавиатуру", async ({ page }) => {
  await login(page, "admin", "admin");
  await openVersionsPanel(page);
  const region = page.getByRole("region", { name: "Версии записи" });
  await expect(region).toHaveCount(1);
  await expect(region).toHaveAttribute("role", "region");
  await expect(region).toHaveAttribute("aria-label", "Версии записи");
});
