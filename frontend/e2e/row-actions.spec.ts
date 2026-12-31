import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";
import {
  chooseOption,
  clickRowAction,
  closeRecordPanel,
  confirmRecordDelete,
  createDictionary,
  chooseTheme,
  login,
  openCatalog,
  openCreatePanel,
  openDictionary,
  uniqueName,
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

async function expectActionTarget(page: import("@playwright/test").Page) {
  const box = await page.getByTestId("record-actions").first().boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(24);
  expect(box!.height).toBeGreaterThanOrEqual(24);
  return box!;
}

test("меню строки открывает правку и удаляет запись после ввода ключа", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await expect(page.getByTestId("record-edit")).toHaveCount(0);
  await expect(page.getByTestId("record-delete")).toHaveCount(0);
  await page.getByTestId("record-actions").first().click();
  await expect(page.getByTestId("record-edit")).toBeVisible();
  await expect(page.getByTestId("record-delete")).toBeVisible();
  await expect(page.getByTestId("record-versions")).toHaveCount(0);
  await expect(page.getByTestId("record-actions").first()).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("record-edit")).toHaveCount(0);
  await expect(page.getByTestId("record-actions").first()).toBeFocused();

  const name = uniqueName("ui_row");
  await createDictionary(page, { name, historized: false });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("K-1");
  await page.getByTestId("field-name").fill("Ключ");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("K-1");
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await clickRowAction(page, "record-edit");
  await expect(page.getByTestId("record-edit")).toHaveCount(0);
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await expect(page.getByTestId("field-name")).toHaveValue("Ключ");
  await closeRecordPanel(page);

  await page.getByTestId("delete-dictionary").click();
  await expect(page.getByTestId("delete-key")).toHaveCount(0);
  await expect(page.getByRole("alertdialog")).toContainText(
    `Удалить таблицу «${name}»?`,
  );
  await page.getByTestId("confirm-cancel").click();

  await clickRowAction(page, "record-delete");
  await expect(page.getByTestId("confirm-accept")).toBeDisabled();
  await expect(page.getByTestId("delete-key-error")).toHaveCount(0);
  await page.getByTestId("delete-key").fill("другой");
  await expect(page.getByTestId("delete-key-error")).toHaveText(
    "Ключ не совпадает.",
  );
  await expect(page.getByTestId("confirm-accept")).toBeDisabled();
  await page.getByTestId("confirm-cancel").click();
  await expect(page.getByTestId("records-table")).toContainText("K-1");

  await clickRowAction(page, "record-delete");
  await expect(page.getByTestId("delete-key")).toHaveValue("");
  await confirmRecordDelete(page, "K-1", true);
  await expect(page.getByTestId("records-table")).not.toContainText("K-1");
});

test("клавиатура, клик снаружи и второе меню строки", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await expectActionTarget(page);
  await page.getByTestId("record-actions").first().focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("record-edit")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("record-edit")).toHaveCount(0);
  await expect(page.getByTestId("record-actions").first()).toBeFocused();

  await page.getByTestId("record-actions").first().click();
  await expect(page.getByTestId("record-edit")).toBeVisible();
  await page.getByTestId("records-toolbar").click();
  await expect(page.getByTestId("record-edit")).toHaveCount(0);

  await page.getByTestId("record-actions").nth(0).click();
  await expect(page.getByTestId("record-edit")).toHaveCount(1);
  await page.getByTestId("record-actions").nth(1).click();
  await expect(page.getByTestId("record-edit")).toHaveCount(1);
  await page.keyboard.press("Escape");
});

test("версии SCD2 открываются из меню строки", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "products");
  await page.getByTestId("record-actions").first().click();
  await expect(page.getByTestId("record-edit")).toBeVisible();
  await expect(page.getByTestId("record-versions")).toBeVisible();
  await expect(page.getByTestId("record-delete")).toBeVisible();
  await page.getByTestId("record-versions").click();
  await expect(page.getByTestId("record-versions")).toHaveCount(0);
  await expect(page.getByTestId("record-history")).toContainText("Ставка 1");
  await expect(page.getByTestId("record-history")).toContainText("Ставка 4");
  await page.getByTestId("history-close").click();
  await expect(page.getByTestId("record-history")).toHaveCount(0);
});

test("составной ключ сверяется как code / name", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_rowpk");
  await openCatalog(page);
  await page.getByTestId("create-dictionary").click();
  await page.getByTestId("dict-name").fill(name);
  await page.getByTestId("dict-title").fill(name);
  await chooseOption(page, "dict-historized", "scd1");
  await page.getByTestId("schema-pk-1").check();
  await page.getByTestId("create-submit").click();
  await openDictionary(page, name);
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("K-1");
  await page.getByTestId("field-name").fill("Ключ");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("K-1");

  await clickRowAction(page, "record-delete");
  await expect(page.getByRole("alertdialog")).toContainText("K-1 / Ключ");
  await page.getByTestId("delete-key").fill("K-1");
  await expect(page.getByTestId("delete-key-error")).toHaveText(
    "Ключ не совпадает.",
  );
  await expect(page.getByTestId("confirm-accept")).toBeDisabled();
  await confirmRecordDelete(page, "K-1 / Ключ", true);
  await expect(page.getByTestId("records-table")).not.toContainText("K-1");
});

test("редактор меняет запись через меню строки", async ({ page }) => {
  await login(page, "editor", "editor");
  await openDictionary(page, "countries");
  await page.getByTestId("record-actions").first().click();
  await expect(page.getByTestId("record-edit")).toBeEnabled();
  await expect(page.getByTestId("record-delete")).toBeEnabled();
  await expect(page.getByTestId("record-versions")).toHaveCount(0);
  await page.keyboard.press("Escape");
});

test("наблюдатель открывает версии и не меняет запись", async ({ page }) => {
  await login(page, "viewer", "viewer");
  await openDictionary(page, "products");
  await page.getByTestId("record-actions").first().click();
  await expect(page.getByTestId("record-edit")).toBeDisabled();
  await expect(page.getByTestId("record-delete")).toBeDisabled();
  await expect(page.getByTestId("record-versions")).toBeEnabled();
  await page.getByTestId("record-versions").click();
  await expect(page.getByTestId("record-history")).toBeVisible();
  await page.getByTestId("history-close").click();
  await expect(page.getByTestId("viewer-readonly")).toHaveText(
    "Просмотр, поиск и выгрузка доступны. Изменение записей недоступно.",
  );
});

test("снимок отключает правку и удаление, откат без поля ключа", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_rowsnap");
  await createDictionary(page, { name, historized: true });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("S-1");
  await page.getByTestId("field-name").fill("Снимок");
  await page.getByTestId("effective-at").fill("10.06.2024 08:00");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("S-1");
  await page.getByTestId("tab-history").click();
  await expect(page.getByTestId("snapshot-open").first()).toBeVisible();
  await page.getByTestId("snapshot-open").first().click();
  await expect(page.getByTestId("records-table")).toContainText("S-1");
  await page.getByTestId("record-actions").click();
  await expect(page.getByTestId("record-edit")).toBeDisabled();
  await expect(page.getByTestId("record-delete")).toBeDisabled();
  await expect(page.getByTestId("record-versions")).toBeEnabled();
  await page.keyboard.press("Escape");

  await page.getByTestId("tab-history").click();
  await expect(page.getByTestId("snapshot-rollback").first()).toBeDisabled();
  await page.getByTestId("history-current").click();
  await expect(page.getByTestId("records-table")).toBeVisible();
  await page.getByTestId("tab-history").click();
  await page.getByTestId("snapshot-rollback").first().click();
  await expect(page.getByTestId("delete-key")).toHaveCount(0);
  await page.getByTestId("confirm-cancel").click();
});

test("ключ удаления: пробел, регистр, Enter и обрыв запроса", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_rowneg");
  await createDictionary(page, { name, historized: false });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("K-1");
  await page.getByTestId("field-name").fill("Ключ");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("K-1");

  await clickRowAction(page, "record-delete");
  await page.getByTestId("delete-key").fill("K-1 ");
  await expect(page.getByTestId("delete-key-error")).toHaveText(
    "Ключ не совпадает.",
  );
  await expect(page.getByTestId("confirm-accept")).toBeDisabled();
  await page.getByTestId("delete-key").fill("k-1");
  await expect(page.getByTestId("delete-key-error")).toHaveText(
    "Ключ не совпадает.",
  );
  await page.getByTestId("delete-key").fill("K-1");
  await expect(page.getByTestId("confirm-accept")).toBeEnabled();
  await page.getByTestId("delete-key").press("Enter");
  await expect(page.getByTestId("records-table")).toContainText("K-1");
  await expect(page.getByTestId("delete-key")).toBeVisible();
  await page.getByTestId("confirm-cancel").click();

  await page.route("**/api/v1/dictionaries/*/records", (route) => {
    if (route.request().method() === "DELETE") return route.abort();
    return route.continue();
  });
  await clickRowAction(page, "record-delete");
  await confirmRecordDelete(page, "K-1", true);
  await expect(page.getByTestId("records-error")).toContainText(
    "Сервис недоступен",
  );
  await expect(page.getByTestId("records-table")).toContainText("K-1");
  await page.unroute("**/api/v1/dictionaries/*/records");

  await openDictionary(page, "products");
  await page.route("**/records/history?**", (route) => route.abort());
  await clickRowAction(page, "record-versions");
  await expect(page.getByTestId("records-error")).toContainText(
    "Сервис недоступен",
  );
  await expect(page.getByTestId("record-history")).toHaveCount(0);
  await page.unroute("**/records/history?**");
});

test("на 390 длинное значение не прячет кнопку Действия", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  const name = uniqueName("ui_rowlong");
  await createDictionary(page, { name, historized: false });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("L-1");
  await page
    .getByTestId("field-name")
    .fill(
      "Длинное значение колонки для проверки обрезки и закреплённых действий",
    );
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("L-1");
  const actions = page.getByTestId("record-actions").first();
  await expect(actions).toBeVisible();
  const box = await actions.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(24);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await actions.click();
  await expect(page.getByTestId("record-edit")).toBeVisible();
  await page.keyboard.press("Escape");
});

test("axe меню и диалога в обеих темах на 1440 и 390", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "products");
  for (const theme of ["ops", "dark"] as const) {
    await chooseTheme(page, theme);
    if (theme === "dark")
      await expect(page.locator("html")).toHaveClass(/dark/);
    else await expect(page.locator("html")).not.toHaveClass(/dark/);
    for (const size of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(size);
      const actions = page.getByTestId("record-actions").first();
      await expect(actions).toBeVisible();
      const box = await expectActionTarget(page);
      expect(box.x + box.width).toBeLessThanOrEqual(size.width);
      await actions.click();
      await expect(page.getByTestId("record-edit")).toBeVisible();
      await expect(page.getByTestId("record-versions")).toBeVisible();
      await expect(page.getByTestId("record-delete")).toBeVisible();
      await expectNoCriticalAxe(page);
      await page.getByTestId("record-delete").click();
      await expect(page.getByTestId("delete-key")).toBeVisible();
      await expectNoCriticalAxe(page);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("delete-key")).toHaveCount(0);
      await expect(page.getByTestId("records-table")).toContainText("A-1");
    }
  }
  await chooseTheme(page, "ops");
  await expect(page.locator("html")).not.toHaveClass(/dark/);
});
