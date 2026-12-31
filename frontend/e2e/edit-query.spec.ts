import { expect, test } from "./fixtures";
import {
  chooseOption,
  clickRowAction,
  closeRecordPanel,
  createDictionary,
  login,
  openCreatePanel,
  uniqueName,
} from "./helpers";

test("правка записи: успех, типы, обязательность, ключ, уникальность, длина и отмена", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_edit");
  await createDictionary(page, { name, historized: false, fields: "typed" });
  await page.getByTestId("tab-schema").click();
  await page.getByTestId("schema-add-field").click();
  await page.getByTestId("schema-name-5").fill("iso");
  await page.getByTestId("schema-unique-5").click();
  await page.getByTestId("save-schema").click();
  await page.getByTestId("tab-records").click();

  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("E-1");
  await page.getByTestId("field-name").fill("Первая");
  await page.getByTestId("field-qty").fill("2");
  await page.getByTestId("field-active").fill("да");
  await page.getByTestId("field-released").fill("10.06.2024");
  await page.getByTestId("field-iso").fill("AA");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("Первая");
  await expect(page.getByTestId("records-table")).toContainText("10.06.2024");

  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("E-2");
  await page.getByTestId("field-name").fill("Вторая");
  await page.getByTestId("field-qty").fill("10");
  await page.getByTestId("field-active").fill("нет");
  await page.getByTestId("field-released").fill("2024-06-11");
  await page.getByTestId("field-iso").fill("BB");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("Вторая");

  await clickRowAction(page, "record-edit");
  await expect(page.getByTestId("field-code")).toBeDisabled();
  await expect(page.getByTestId("field-code-locked")).toHaveText(
    "Первичный ключ после создания не меняется.",
  );
  await page.getByTestId("field-name").fill("Исправленная");
  await page.getByTestId("record-save").click();
  await expect(page.getByTestId("records-table")).toContainText("Исправленная");

  await clickRowAction(page, "record-edit");
  await page.getByTestId("field-qty").fill("abc");
  await page.getByTestId("record-save").click();
  await expect(page.getByTestId("record-error-summary")).toContainText(
    "целое число",
  );
  await expect(page.getByTestId("record-error-summary")).not.toContainText(
    "FieldType",
  );
  await expect(page.getByTestId("field-qty-error")).toContainText(
    "целое число",
  );
  await expect(page.getByTestId("field-qty-error")).not.toContainText(
    "FieldType",
  );

  await page.getByTestId("field-qty").fill("2");
  await page.getByTestId("field-name").fill("");
  await page.getByTestId("record-save").click();
  await expect(page.getByTestId("record-error-summary")).toContainText(
    "обязательно",
  );
  await expect(page.getByTestId("field-name-error")).toContainText(
    "обязательно",
  );

  await page.getByTestId("field-name").fill("Исправленная");
  const code = await page.getByTestId("field-code").inputValue();
  await expect(page.getByTestId("field-code")).toBeDisabled();
  await expect(page.getByTestId("records-table")).toContainText(code);

  await page.getByTestId("field-iso").fill(code === "E-1" ? "BB" : "AA");
  await page.getByTestId("record-save").click();
  await expect(page.getByTestId("record-error-summary")).toContainText(
    "уникальн",
  );

  const longValue = "я".repeat(1000);
  await page.getByTestId("field-iso").fill(code === "E-1" ? "AA" : "BB");
  await page.getByTestId("field-name").fill(longValue);
  await page.getByTestId("record-save").click();
  await expect(page.getByTestId("records-table")).toContainText("яяя");
  await clickRowAction(page, "record-edit");
  await expect(page.getByTestId("field-name")).toHaveAttribute(
    "maxlength",
    "1000",
  );
  await closeRecordPanel(page);

  await clickRowAction(page, "record-edit");
  await page.getByTestId("field-name").fill("Черновик");
  await closeRecordPanel(page);
  await expect(page.getByTestId("records-table")).not.toContainText("Черновик");
});

test("будущая дата действия и некорректная дата", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_future");
  await createDictionary(page, { name, historized: true });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("F-1");
  await page.getByTestId("field-name").fill("Сейчас");
  await page.getByTestId("effective-at").fill("10.06.2024 08:00");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("Сейчас");

  await clickRowAction(page, "record-edit");
  await page.getByTestId("field-name").fill("Потом");
  await page.getByTestId("effective-at").fill("01.01.2099 00:00");
  await page.getByTestId("record-save").click();
  await expect(page.getByTestId("records-table")).toContainText("Сейчас");
  await expect(page.getByTestId("records-table")).not.toContainText("Потом");

  await chooseOption(page, "as-of-mode", "datetime");
  await page.getByTestId("as-of-dttm").fill("02.01.2099 00:00");
  await expect(page.getByTestId("as-of-dttm")).not.toHaveValue("");
  await page.getByTestId("apply-filters").click();
  await expect(page.getByTestId("records-table")).toContainText("Потом");

  await chooseOption(page, "as-of-mode", "date");
  await page.getByTestId("as-of-date").fill("31.02.2024");
  await expect(page.getByTestId("as-of-date-error")).toContainText(
    "Некорректная дата",
  );

  await openCreatePanel(page);
  await page.getByTestId("effective-at").fill("not-a-date");
  await page.getByTestId("field-code").fill("F-2");
  await page.getByTestId("field-name").fill("Ошибка");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("record-error-summary")).toContainText(
    /дата|Некорректн/i,
  );
  await expect(page.getByTestId("effective-at-error")).toContainText(
    /дата|Некорректн/i,
  );
});

test("фильтр без совпадений, пустые значения и сортировка чисел, дат и кириллицы", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_sort");
  await createDictionary(page, { name, historized: false, fields: "typed" });
  const rows = [
    ["N-2", "Беларусь", "10", "да", "2024-03-01"],
    ["N-1", "Армения", "2", "да", "2024-01-01"],
    ["N-3", "Россия", "", "нет", "2024-06-10"],
  ];
  for (const [code, title, qty, active, released] of rows) {
    await openCreatePanel(page);
    await page.getByTestId("field-code").fill(code);
    await page.getByTestId("field-name").fill(title);
    await page.getByTestId("field-qty").fill(qty);
    await page.getByTestId("field-active").fill(active);
    await page.getByTestId("field-released").fill(released);
    await page.getByTestId("record-insert").click();
    await expect(page.getByTestId("records-table")).toContainText(code);
  }

  await chooseOption(page, "filter-field", "name");
  await page.getByTestId("filter-value").fill("нет-такого");
  await page.getByTestId("apply-filters").click();
  await expect(page.getByTestId("page-status")).toContainText("0 записей");

  await page.getByTestId("filter-value").fill("");
  await chooseOption(page, "filter-field", "qty");
  await page.getByTestId("filter-value").fill("2");
  await page.getByTestId("apply-filters").click();
  await expect(page.getByTestId("page-status")).toContainText("1 записей");
  await expect(page.getByTestId("records-table")).toContainText("Армения");

  await page.getByTestId("filter-value").fill("");
  await page.getByTestId("apply-filters").click();
  await page.getByTestId("sort-qty").click();
  await expect(
    page.getByTestId("records-table").locator("tbody tr").first(),
  ).toContainText("Россия");
  await expect(
    page.getByTestId("records-table").locator("tbody tr").nth(1),
  ).toContainText("Армения");

  await page.getByTestId("sort-released").click();
  await expect(
    page.getByTestId("records-table").locator("tbody tr").first(),
  ).toContainText("Армения");

  await page.getByTestId("sort-name").click();
  await expect(
    page.getByTestId("records-table").locator("tbody tr").first(),
  ).toContainText("Армения");
  await expect(
    page.getByTestId("records-table").locator("tbody tr").nth(2),
  ).toContainText("Россия");
});
