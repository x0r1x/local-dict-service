import { expect, test } from "./fixtures";
import {
  chooseOption,
  confirmAction,
  createDictionary,
  login,
  openCreatePanel,
  openDictionary,
  uniqueName,
} from "./helpers";

test("схема: переименование, удаление, описание, расширение и отказ сужения, сброс", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_evol");
  await createDictionary(page, { name, historized: false, fields: "typed" });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("S-1");
  await page.getByTestId("field-name").fill("Строка");
  await page.getByTestId("field-qty").fill("3");
  await page.getByTestId("field-active").fill("да");
  await page.getByTestId("field-released").fill("2024-06-10");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("S-1");

  await page.getByTestId("tab-schema").click();
  await page.getByTestId("schema-name-1").fill("title");
  await page.getByTestId("schema-doc-1").fill("Название");
  await chooseOption(page, "schema-type-2", "long");
  await page.getByTestId("schema-add-field").click();
  await page.getByTestId("schema-name-5").fill("note");
  await page.getByTestId("save-schema").click();
  await page.getByTestId("tab-records").click();
  await expect(page.getByRole("columnheader", { name: "title" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "note" })).toBeVisible();

  await page.getByTestId("tab-schema").click();
  await expect(page.getByTestId("schema-doc-1")).toHaveValue("Название");
  await chooseOption(page, "schema-type-2", "int");
  await page.getByTestId("save-schema").click();
  await expect(page.getByTestId("schema-error")).toContainText(
    "Нельзя изменить тип",
  );

  await page.getByTestId("schema-reset").click();
  await expect(page.getByTestId("schema-type-2")).toContainText("long");

  await page.getByTestId("schema-delete-5").click();
  await page.getByTestId("save-schema").click();
  await page.getByTestId("tab-records").click();
  await expect(page.getByRole("columnheader", { name: "note" })).toHaveCount(0);

  await page.getByTestId("tab-schema").click();
  await page.getByTestId("schema-name-1").fill("draft");
  await page.getByTestId("schema-reset").click();
  await expect(page.getByTestId("schema-name-1")).toHaveValue("title");
});

test("сужение типа схемы не показывает FieldType", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_narrow");
  await createDictionary(page, { name, historized: false, fields: "typed" });
  await page.getByTestId("tab-schema").click();
  await chooseOption(page, "schema-type-2", "long");
  const promoted = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/v1/dictionaries/${name}/schema`) &&
      response.request().method() === "PUT",
  );
  await page.getByTestId("save-schema").click();
  expect((await promoted).ok()).toBeTruthy();
  await expect(page.getByTestId("schema-type-2")).toContainText("long");
  await chooseOption(page, "schema-type-2", "int");
  await expect(page.getByTestId("schema-type-2")).toContainText("int");
  await page.getByTestId("save-schema").click();
  await expect(page.getByTestId("schema-error")).toContainText(
    "Нельзя изменить тип",
  );
  await expect(page.getByTestId("schema-error")).not.toContainText(
    "FieldType.",
  );
  await expect(page.getByTestId("schema-error")).not.toContainText(
    "FieldType.LONG",
  );
  await expect(page.getByTestId("schema-error")).not.toContainText(
    "FieldType.INT",
  );
  await expect(page.locator("body")).not.toContainText("FieldType.");
});

test("сохранение схемы SCD2 не теряет колонки интервала", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_scd2schema");
  await createDictionary(page, { name, historized: true });
  await page.getByTestId("tab-schema").click();
  await page.getByTestId("schema-doc-1").fill("Название");
  const saved = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/v1/dictionaries/${name}/schema`) &&
      response.request().method() === "PUT",
  );
  await page.getByTestId("save-schema").click();
  expect((await saved).ok()).toBeTruthy();
  await page.getByTestId("tab-records").click();
  await expect(
    page.getByRole("columnheader", { name: "valid_from_dttm" }),
  ).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "valid_to_dttm" }),
  ).toBeVisible();
});

test("сохранение схемы SCD2 с своими колонками интервала добавляет поле", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_scd2edge");
  await createDictionary(page, { name, historized: true, custom: true });
  await page.getByTestId("tab-schema").click();
  await expect(page.getByTestId("schema-interval-from")).toHaveText("start_at");
  await expect(page.getByTestId("schema-interval-to")).toHaveText("end_at");
  await page.getByTestId("schema-add-field").click();
  await page.getByTestId("schema-name-2").fill("note");
  await page.getByTestId("save-schema").click();
  await page.getByTestId("tab-records").click();
  await expect(page.getByRole("columnheader", { name: "note" })).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "start_at" }),
  ).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "end_at" }),
  ).toBeVisible();
});

test("обрыв сохранения схемы SCD2 и отказ для редактора", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_scd2neg");
  await createDictionary(page, { name, historized: true });
  await page.getByTestId("tab-schema").click();
  await page.getByTestId("schema-doc-1").fill("Черновик");
  await page.route(`**/api/v1/dictionaries/${name}/schema`, (route) => {
    if (route.request().method() === "PUT") return route.abort();
    return route.continue();
  });
  await page.getByTestId("save-schema").click();
  await expect(page.getByTestId("schema-error")).toContainText(
    "Сервис недоступен",
  );
  await page.unroute(`**/api/v1/dictionaries/${name}/schema`);
  await page.getByTestId("schema-name-1").fill("1bad");
  await page.getByTestId("save-schema").click();
  await expect(page.getByTestId("schema-error")).toContainText(
    "Некорректное имя поля",
  );
  await page.getByTestId("user-menu").click();
  await page.getByTestId("logout").click();
  await page.waitForURL(/\/realms\/[^/]+\/protocol\/openid-connect\/auth/);
  await expect(page.getByLabel("username")).toBeVisible();
  await login(page, "editor", "editor");
  await openDictionary(page, name);
  await page.getByTestId("tab-schema").click();
  await expect(page.getByTestId("save-schema")).toHaveCount(0);
});

test("повторный откат к сохранённому снимку проходит, одинаковые снимки дают пустой diff", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_anc");
  await createDictionary(page, { name, historized: false });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("A-1");
  await page.getByTestId("field-name").fill("Данные");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("page-status")).toContainText("1 записей");
  await page.getByTestId("tab-history").click();
  await expect(page.getByTestId("snapshot-rollback").first()).toBeVisible();

  const ids = await page
    .getByTestId("snapshot-open")
    .evaluateAll((buttons) =>
      buttons.map((button) => button.closest("tr")?.textContent || ""),
    );
  expect(ids.length).toBeGreaterThan(1);

  await page.getByTestId("diff-left").click();
  const values = await page
    .locator('[role="option"]')
    .evaluateAll((items) =>
      items
        .map((item) => item.getAttribute("data-value") || "")
        .filter(Boolean),
    );
  await page.keyboard.press("Escape");
  await chooseOption(page, "diff-left", values[0]);
  await chooseOption(page, "diff-right", values[0]);
  await page.getByTestId("diff-run").click();
  await expect(page.getByTestId("diff-result")).toContainText(
    "Добавлено: 0, удалено: 0, изменено: 0",
  );

  await page
    .getByRole("row")
    .filter({ hasText: "создание таблицы" })
    .getByTestId("snapshot-rollback")
    .click();
  const firstRollback = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/v1/dictionaries/${name}/rollback`) &&
      response.request().method() === "POST",
  );
  await confirmAction(page, true);
  expect((await firstRollback).ok()).toBeTruthy();
  await expect(page.getByText("текущий")).toBeVisible();
  await expect(
    page
      .getByTestId("history-table")
      .getByRole("row")
      .filter({ hasText: "Текущий" })
      .getByTestId("snapshot-rollback"),
  ).toHaveCount(0);
  await page.getByTestId("tab-records").click();
  await expect(page.getByTestId("page-status")).toContainText("0 записей");
  await page.getByTestId("tab-history").click();
  await page
    .getByRole("row")
    .filter({ hasText: "добавление" })
    .getByTestId("snapshot-rollback")
    .click();
  const secondRollback = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/v1/dictionaries/${name}/rollback`) &&
      response.request().method() === "POST",
  );
  await confirmAction(page, true);
  expect((await secondRollback).ok()).toBeTruthy();
  await expect(page.getByTestId("history-error")).toHaveCount(0);
  await expect(page.getByText("текущий")).toBeVisible();
  await page.getByTestId("tab-records").click();
  await expect(page.getByTestId("page-status")).toContainText("1 записей");
  await expect(page.getByTestId("records-table")).toContainText("A-1");
  await expect(page.getByTestId("records-table")).toContainText("Данные");
});
