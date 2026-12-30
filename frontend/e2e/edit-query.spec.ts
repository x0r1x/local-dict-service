import { expect, test } from "./fixtures";
import { chooseOption, createDictionary, login, uniqueName } from "./helpers";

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

  await page.getByTestId("field-code").fill("E-1");
  await page.getByTestId("field-name").fill("Первая");
  await page.getByTestId("field-qty").fill("2");
  await page.getByTestId("field-active").fill("да");
  await page.getByTestId("field-released").fill("10.06.2024");
  await page.getByTestId("field-iso").fill("AA");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("Первая");
  await expect(page.getByTestId("records-table")).toContainText("10.06.2024");

  await page.getByTestId("field-code").fill("E-2");
  await page.getByTestId("field-name").fill("Вторая");
  await page.getByTestId("field-qty").fill("10");
  await page.getByTestId("field-active").fill("нет");
  await page.getByTestId("field-released").fill("2024-06-11");
  await page.getByTestId("field-iso").fill("BB");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("Вторая");

  await page.getByTestId("record-edit").first().click();
  await page.getByTestId("field-name").fill("Исправленная");
  await page.getByTestId("record-save").click();
  await expect(page.getByTestId("records-table")).toContainText("Исправленная");

  await page.getByTestId("record-edit").first().click();
  await page.getByTestId("field-qty").fill("abc");
  await page.getByTestId("record-save").click();
  await expect(page.getByTestId("records-error")).toContainText(
    "некорректное значение",
  );

  await page.getByTestId("field-qty").fill("2");
  await page.getByTestId("field-name").fill("");
  await page.getByTestId("record-save").click();
  await expect(page.getByTestId("records-error")).toContainText("обязательно");

  await page.getByTestId("field-name").fill("Исправленная");
  const code = await page.getByTestId("field-code").inputValue();
  await page.getByTestId("field-code").fill("E-9");
  await page.getByTestId("record-save").click();
  await expect(page.getByTestId("records-error")).toContainText(
    "Первичный ключ нельзя изменить",
  );
  await expect(page.getByTestId("records-table")).toContainText(code);

  await page.getByTestId("field-code").fill(code);
  await page.getByTestId("field-iso").fill(code === "E-1" ? "BB" : "AA");
  await page.getByTestId("record-save").click();
  await expect(page.getByTestId("records-error")).toContainText("уникальн");

  const longValue = "я".repeat(1000);
  await page.getByTestId("field-iso").fill(code === "E-1" ? "AA" : "BB");
  await page.getByTestId("field-name").fill(longValue);
  await page.getByTestId("record-save").click();
  await expect(page.getByTestId("records-table")).toContainText("яяя");
  await expect(page.getByTestId("field-name")).toHaveAttribute(
    "maxlength",
    "1000",
  );

  await page.getByTestId("record-edit").first().click();
  await page.getByTestId("field-name").fill("Черновик");
  await page.getByTestId("record-cancel").click();
  await expect(page.getByTestId("field-name")).toHaveValue("");
  await expect(page.getByTestId("records-table")).not.toContainText("Черновик");
});

test("будущая дата действия и некорректная дата", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_future");
  await createDictionary(page, { name, historized: true });
  await page.getByTestId("field-code").fill("F-1");
  await page.getByTestId("field-name").fill("Сейчас");
  await page.getByTestId("effective-at").fill("10.06.2024 08:00");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("Сейчас");

  await page.getByTestId("record-edit").click();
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

  await page.getByTestId("record-cancel").click();
  await page.getByTestId("effective-at").fill("not-a-date");
  await page.getByTestId("field-code").fill("F-2");
  await page.getByTestId("field-name").fill("Ошибка");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-error")).toContainText(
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
  await chooseOption(page, "sort-by", "qty");
  await chooseOption(page, "sort-dir", "asc");
  await expect(
    page.getByTestId("records-table").locator("tbody tr").first(),
  ).toContainText("Россия");
  await expect(
    page.getByTestId("records-table").locator("tbody tr").nth(1),
  ).toContainText("Армения");

  await chooseOption(page, "sort-by", "released");
  await expect(
    page.getByTestId("records-table").locator("tbody tr").first(),
  ).toContainText("Армения");

  await chooseOption(page, "sort-by", "name");
  await expect(
    page.getByTestId("records-table").locator("tbody tr").first(),
  ).toContainText("Армения");
  await expect(
    page.getByTestId("records-table").locator("tbody tr").nth(2),
  ).toContainText("Россия");
});
