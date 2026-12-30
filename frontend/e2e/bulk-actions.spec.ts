import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";
import {
  confirmAction,
  createDictionary,
  login,
  openDictionary,
  uniqueName,
} from "./helpers";

async function expectNoCriticalAxe(page: import("@playwright/test").Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  const serious = results.violations.filter((item) =>
    ["critical", "serious"].includes(item.impact || ""),
  );
  expect(serious, JSON.stringify(serious, null, 2)).toEqual([]);
}

async function seedTwo(page: import("@playwright/test").Page) {
  const name = uniqueName("ui_bulk");
  await createDictionary(page, { name, historized: false });
  for (const [code, title] of [
    ["B-1", "Первая"],
    ["B-2", "Вторая"],
  ]) {
    await page.getByTestId("field-code").fill(code);
    await page.getByTestId("field-name").fill(title);
    await page.getByTestId("record-insert").click();
    await expect(page.getByTestId("records-table")).toContainText(code);
  }
  return name;
}

test("выбор строк открывает пакетную панель и выгружает CSV", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await seedTwo(page);
  await page.getByTestId("select-record-B-1").click();
  await page.getByTestId("select-record-B-2").click();
  await expect(page.getByTestId("bulk-count")).toHaveText("Выбрано: 2");
  await expect(page.getByTestId("record-actions").first()).toBeDisabled();
  const downloadPromise = page.waitForEvent("download");
  await page.getByTestId("bulk-export").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toContain("selected.csv");
  const path = await download.path();
  const text = await import("node:fs").then((fs) =>
    fs.readFileSync(path || "", "utf8"),
  );
  expect(text).toContain("B-1");
  expect(text).toContain("B-2");
  await page.getByTestId("bulk-clear").click();
  await expect(page.getByTestId("bulk-bar")).toHaveCount(0);
  await expect(page.getByTestId("record-actions").first()).toBeEnabled();
});

test("пакетное удаление подтверждается и отменяется", async ({ page }) => {
  await login(page, "admin", "admin");
  await seedTwo(page);
  await page.getByTestId("select-all-records").click();
  await expect(page.getByTestId("bulk-count")).toHaveText("Выбрано: 2");
  await page.getByTestId("bulk-delete").click();
  await confirmAction(page, false);
  await expect(page.getByTestId("records-table")).toContainText("B-1");
  await page.getByTestId("bulk-delete").click();
  await confirmAction(page, true);
  await expect(page.getByTestId("page-status")).toContainText("0 записей");
});

test("наблюдатель выгружает выбранные строки и не удаляет их", async ({
  page,
}) => {
  await login(page, "viewer", "viewer");
  await openDictionary(page, "countries");
  await page.getByTestId("select-record-AM").click();
  await expect(page.getByTestId("bulk-export")).toBeEnabled();
  await expect(page.getByTestId("bulk-delete")).toBeDisabled();
});

test("пакетная панель проходит axe в обеих темах и на узком экране", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await page.getByTestId("select-record-AM").click();
  await expect(page.getByTestId("bulk-bar")).toBeVisible();
  await expectNoCriticalAxe(page);
  await page.getByTestId("theme-dark").click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.waitForTimeout(300);
  await expectNoCriticalAxe(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("bulk-bar")).toBeVisible();
});
