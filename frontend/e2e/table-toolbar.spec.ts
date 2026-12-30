import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";
import { login, openDictionary } from "./helpers";

async function expectNoCriticalAxe(page: import("@playwright/test").Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  const serious = results.violations.filter((item) =>
    ["critical", "serious"].includes(item.impact || ""),
  );
  expect(serious, JSON.stringify(serious, null, 2)).toEqual([]);
}

test("панель таблицы показывает подписи, плотность и столбцы", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await expect(page.getByTestId("records-toolbar")).toBeVisible();
  await expect(page.getByTestId("sort-code")).toContainText(
    "Код ISO 3166-1 alpha-2",
  );
  await expect(page.getByTestId("sort-code")).toContainText("code");
  const comfortableHeight = await page
    .getByTestId("records-table")
    .locator("tbody tr")
    .first()
    .evaluate((node) => node.getBoundingClientRect().height);
  await page.getByTestId("density-compact").click();
  await expect(page.getByTestId("records-table")).toHaveAttribute(
    "data-density",
    "compact",
  );
  await expect
    .poll(async () =>
      page
        .getByTestId("records-table")
        .locator("tbody tr")
        .first()
        .evaluate((node) => node.getBoundingClientRect().height),
    )
    .toBeLessThan(comfortableHeight);
  await page.getByTestId("columns-menu").click();
  await page.getByTestId("column-toggle-name").click();
  await expect(page.getByTestId("sort-name")).toHaveCount(0);
  await expect(page.getByTestId("sort-code")).toBeVisible();
  await expect(page.getByTestId("column-toggle-code")).toBeDisabled();
});

test("пустой поиск объясняет отсутствие записей и сбрасывается", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await page.getByTestId("record-search").fill("нет-такой-записи");
  await page.getByTestId("apply-filters").click();
  await expect(page.getByTestId("records-no-match")).toContainText(
    "Записи не найдены",
  );
  await page.getByTestId("reset-search").click();
  await expect(page.getByTestId("records-no-match")).toHaveCount(0);
  await expect(page.getByTestId("records-table")).toContainText("Россия");
});

test("панель таблицы проходит axe в обеих темах и на узком экране", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await expectNoCriticalAxe(page);
  await page.getByTestId("theme-dark").click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.waitForTimeout(300);
  await expectNoCriticalAxe(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("records-toolbar")).toBeVisible();
  await expect(page.getByTestId("records-table")).toBeVisible();
});
