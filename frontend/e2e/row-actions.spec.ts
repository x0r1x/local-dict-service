import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";
import {
  clickRowAction,
  confirmRecordDelete,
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

test("меню строки открывает правку и удаляет запись после ввода ключа", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await expect(page.getByTestId("record-edit")).toHaveCount(0);
  await page.getByTestId("record-actions").first().click();
  await expect(page.getByTestId("record-edit")).toBeVisible();
  await expect(page.getByTestId("record-delete")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("record-edit")).toHaveCount(0);

  const name = uniqueName("ui_row");
  await createDictionary(page, { name, historized: false });
  await page.getByTestId("field-code").fill("K-1");
  await page.getByTestId("field-name").fill("Ключ");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("K-1");
  await clickRowAction(page, "record-edit");
  await expect(page.getByTestId("record-edit")).toHaveCount(0);
  await expect(page.getByTestId("field-name")).toHaveValue("Ключ");
  await page.getByTestId("record-cancel").click();

  await clickRowAction(page, "record-delete");
  await expect(page.getByTestId("confirm-accept")).toBeDisabled();
  await page.getByTestId("delete-key").fill("другой");
  await expect(page.getByTestId("delete-key-error")).toHaveText(
    "Ключ не совпадает.",
  );
  await expect(page.getByTestId("confirm-accept")).toBeDisabled();
  await confirmRecordDelete(page, "K-1", true);
  await expect(page.getByTestId("records-table")).not.toContainText("K-1");
});

test("меню строки проходит axe в обеих темах и на узком экране", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await page.getByTestId("record-actions").first().click();
  await expectNoCriticalAxe(page);
  await page.keyboard.press("Escape");
  await page.getByTestId("theme-dark").click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.waitForTimeout(300);
  await page.getByTestId("record-actions").first().click();
  await expectNoCriticalAxe(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const actions = page.getByTestId("record-actions").first();
  await expect(actions).toBeVisible();
  const box = await actions.boundingBox();
  expect(box).not.toBeNull();
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
});
