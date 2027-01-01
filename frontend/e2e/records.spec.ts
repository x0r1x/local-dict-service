import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./fixtures";
import {
  chooseOption,
  chooseTheme,
  clickRowAction,
  closeRecordPanel,
  confirmRecordDelete,
  createDictionary,
  login,
  openCatalog,
  openCreatePanel,
  openDictionary,
  uniqueName,
  waitForSettledUi,
  writeTemp,
} from "./helpers";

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

async function fulfillServerError(page: Page, name: string, status: 500 | 502) {
  await page.route(
    `**/api/v1/dictionaries/${name}/records?**`,
    async (route) => {
      if (route.request().method() !== "GET") {
        await route.continue();
        return;
      }
      await route.fulfill({
        status,
        contentType: "application/problem+json",
        body: JSON.stringify({
          detail: "Internal Server Error",
          title: "Internal Server Error",
        }),
      });
    },
  );
}

async function delayRecordList(page: Page, name: string, ms: number) {
  await page.route(
    `**/api/v1/dictionaries/${name}/records?**`,
    async (route) => {
      if (route.request().method() !== "GET") {
        await route.continue();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, ms));
      await route.continue();
    },
  );
}

async function expectLoadingChrome(page: Page) {
  const loading = page.getByTestId("records-loading");
  await expect(loading).toBeVisible();
  await expect(loading).toHaveText("Загрузка…");
  await expect(loading).toHaveAttribute("role", "status");
  await expect(page.getByTestId("records-table")).toHaveAttribute(
    "aria-busy",
    "true",
  );
  await expect(page.getByText("0 записей")).toHaveCount(0);
  await expect(page.getByTestId("records-empty")).toHaveCount(0);
  await expect(page.getByText("В справочнике пока нет записей.")).toHaveCount(
    0,
  );
  const nested = await loading.evaluate((node) => {
    const table = document.querySelector('[data-testid="records-table"]');
    return Boolean(table && (table.contains(node) || node.contains(table)));
  });
  expect(nested).toBe(false);
}

async function expectSettledTable(page: Page) {
  await expect(page.getByTestId("records-loading")).toHaveCount(0);
  await expect(page.getByTestId("records-table")).toHaveAttribute(
    "aria-busy",
    "false",
  );
}

async function openCountriesFromCatalog(page: Page) {
  await openDictionary(page, "currencies");
  await openCatalog(page);
  await page.getByTestId("dict-link-countries").click();
  await expect(page.getByTestId("records-table")).toBeVisible();
}

test("поиск, фильтр, сортировка и пустой результат", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await page.getByTestId("record-search").fill("Рос");
  await page.getByTestId("apply-filters").click();
  await expect(page.getByTestId("records-table")).toContainText("Россия");
  await expect(page.getByTestId("page-status")).toContainText("1 записей");

  await page.getByTestId("record-search").fill("%_нет");
  await page.getByTestId("apply-filters").click();
  await expect(page.getByTestId("page-status")).toContainText("0 записей");
  await expect(page.getByTestId("records-no-match")).toContainText(
    "Записи не найдены",
  );

  await page.getByTestId("record-search").fill("");
  await chooseOption(page, "filter-field", "code");
  await page.getByTestId("filter-value").fill("KZ");
  await page.getByTestId("apply-filters").click();
  await expect(page.getByTestId("records-table")).toContainText("Казахстан");

  await page.getByTestId("filter-value").fill("");
  await page.getByTestId("apply-filters").click();
  await page.getByTestId("sort-code").click();
  await expect(
    page.locator("th", { has: page.getByTestId("sort-code") }),
  ).toHaveAttribute("aria-sort", "descending");
  await expect(
    page.getByTestId("records-table").locator("tbody tr").first(),
  ).toContainText("RU");
  await page.getByTestId("sort-code").click();
  await expect(
    page.locator("th", { has: page.getByTestId("sort-code") }),
  ).toHaveAttribute("aria-sort", "ascending");
  await expect(
    page.getByTestId("records-table").locator("tbody tr").first(),
  ).toContainText("AM");
});

test("пагинация на первой и последней странице", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_page");
  await createDictionary(page, { name, historized: false });
  const lines = ["code,name"];
  for (let index = 1; index <= 12; index += 1)
    lines.push(`c${index},Name ${index}`);
  const file = writeTemp(`${name}.csv`, lines.join("\n"));
  await page.getByTestId("tab-import").click();
  await page.getByTestId("import-file").setInputFiles(file);
  await page.getByTestId("import-preview").click();
  await page.getByTestId("import-commit").click();
  await page.getByTestId("tab-records").click();
  await expect(page.getByTestId("page-status")).toContainText("Стр. 1 · 12");
  await expect(page.getByTestId("page-prev")).toBeDisabled();
  await page.getByTestId("page-next").click();
  await expect(page.getByTestId("page-status")).toContainText("Стр. 2 · 12");
  await expect(page.getByTestId("records-table")).toContainText("c8");
  await expect(page.getByTestId("records-table")).toContainText("c9");
  await expect(page.getByTestId("records-table")).not.toContainText("c1");
  await expect(
    page.getByTestId("records-table").locator("tbody tr"),
  ).toHaveCount(2);
  await expect(page.getByTestId("page-next")).toBeDisabled();
  await page.getByTestId("page-prev").click();
  await expect(page.getByTestId("page-prev")).toBeDisabled();
});

test("обрыв следующей страницы показывает ошибку и оставляет текущие записи", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_pagefail");
  await createDictionary(page, { name, historized: false });
  const lines = ["code,name"];
  for (let index = 1; index <= 12; index += 1)
    lines.push(`c${index},Name ${index}`);
  const file = writeTemp(`${name}.csv`, lines.join("\n"));
  await page.getByTestId("tab-import").click();
  await page.getByTestId("import-file").setInputFiles(file);
  await page.getByTestId("import-preview").click();
  await page.getByTestId("import-commit").click();
  await page.getByTestId("tab-records").click();
  await expect(page.getByTestId("records-table")).toContainText("c1");
  await page.route(`**/api/v1/dictionaries/${name}/records?**`, (route) => {
    if (route.request().url().includes("page=2")) return route.abort();
    return route.continue();
  });
  await page.getByTestId("page-next").click();
  await expect(page.getByTestId("records-error")).toContainText(
    "Сервис недоступен",
  );
  await expect(page.getByTestId("records-table")).toContainText("c1");
  await expect(page.getByTestId("page-status")).toContainText("Стр. 1");
  await page.unroute(`**/api/v1/dictionaries/${name}/records?**`);
  await page.reload();
  await expect(page.getByTestId("app-shell")).toBeVisible();
  await openDictionary(page, name);
  await page.getByTestId("page-next").click();
  await expect(page.getByTestId("page-status")).toContainText("Стр. 2 · 12");
});

test("создание записи проверяет обязательность, типы, дубли и отмену", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_rec");
  await createDictionary(page, { name, historized: false, fields: "typed" });
  await openCreatePanel(page);
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("record-error-summary")).toContainText(
    "обязательно",
  );
  await expect(page.getByTestId("field-code-error")).toContainText(
    "обязательно",
  );

  await page.getByTestId("field-code").fill("A-1");
  await page.getByTestId("field-name").fill('Альфа "кавычка" %_');
  await page.getByTestId("field-qty").fill("abc");
  await page.getByTestId("field-active").fill("maybe");
  await page.getByTestId("field-released").fill("not-a-date");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await expect(page.getByTestId("field-released-error")).toContainText(
    "ДД.ММ.ГГГГ",
  );

  await page.getByTestId("field-released").fill("2024-06-10");
  await page.getByTestId("record-insert").click();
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

  await page.getByTestId("field-qty").fill("3");
  await page.getByTestId("field-active").fill("да");
  await page.getByTestId("field-released").fill("2024-06-10");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("Альфа");
  await expect(page.getByTestId("record-panel")).toHaveCount(0);

  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("A-1");
  await page.getByTestId("field-name").fill("Другое");
  await page.getByTestId("field-qty").fill("1");
  await page.getByTestId("field-active").fill("true");
  await page.getByTestId("field-released").fill("2024-06-11");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("record-error-summary")).toContainText(
    /ключ|уникальн/i,
  );
  await closeRecordPanel(page);

  await clickRowAction(page, "record-edit");
  await page.getByTestId("field-name").fill("Черновик");
  await page.getByTestId("record-cancel").click();
  await expect(page.getByTestId("confirm-accept")).toBeVisible();
  await page.getByTestId("confirm-accept").click();
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await expect(page.getByTestId("records-table")).toContainText("Альфа");
});

test("повторное сохранение не создаёт дубль, удаление можно отменить", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_dup");
  await createDictionary(page, { name, historized: false });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("Z-1");
  await page.getByTestId("field-name").fill("Один");
  await page.getByTestId("record-insert").dblclick();
  await expect(page.getByTestId("page-status")).toContainText("1 записей");

  await clickRowAction(page, "record-delete");
  await confirmRecordDelete(page, "Z-1", false);
  await expect(page.getByTestId("records-table")).toContainText("Z-1");
  await clickRowAction(page, "record-delete");
  await confirmRecordDelete(page, "Z-1", true);
  await expect(page.getByTestId("page-status")).toContainText("0 записей");
});

test("Enter в поиске применяет фильтр как кнопка Применить", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await expect(page.getByTestId("records-filter-form")).toBeVisible();
  await expect(page.getByTestId("apply-filters")).toHaveAttribute(
    "type",
    "submit",
  );
  await expect(
    page.getByTestId("records-filter-form").getByTestId("density-compact"),
  ).toHaveCount(0);
  await expect(
    page.getByTestId("records-filter-form").getByTestId("columns-menu"),
  ).toHaveCount(0);
  await page.getByTestId("record-search").fill("Рос");
  await page.getByTestId("record-search").press("Enter");
  await expect(page.getByTestId("records-table")).toContainText("RU");
  await expect(page.getByTestId("records-table")).toContainText("Россия");
  await expect(page.getByTestId("records-table")).not.toContainText("KZ");
  await expect(page.getByTestId("page-status")).toContainText("1 записей");
});

test("Enter в пустом поиске, фильтре и на кнопке Применить", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await page.getByTestId("record-search").fill("Рос");
  await page.getByTestId("apply-filters").click();
  await expect(page.getByTestId("records-table")).not.toContainText("KZ");

  await page.getByTestId("record-search").fill("");
  await page.getByTestId("record-search").press("Enter");
  await expect(page.getByTestId("records-table")).toContainText("KZ");
  await expect(page.getByTestId("records-table")).toContainText("RU");

  await chooseOption(page, "filter-field", "code");
  await page.getByTestId("filter-value").fill("KZ");
  await page.getByTestId("filter-value").press("Enter");
  await expect(page.getByTestId("records-table")).toContainText("Казахстан");
  await expect(page.getByTestId("records-table")).not.toContainText("RU");

  await page.getByTestId("filter-value").fill("");
  await page.getByTestId("apply-filters").focus();
  await page.getByTestId("apply-filters").press("Enter");
  await expect(page.getByTestId("records-table")).toContainText("RU");
  await expect(page.getByTestId("records-table")).toContainText("KZ");

  const name = uniqueName("ui_enterpage");
  await createDictionary(page, { name, historized: false });
  const lines = ["code,name"];
  for (let index = 1; index <= 12; index += 1)
    lines.push(`c${index},Name ${index}`);
  const file = writeTemp(`${name}.csv`, lines.join("\n"));
  await page.getByTestId("tab-import").click();
  await page.getByTestId("import-file").setInputFiles(file);
  await page.getByTestId("import-preview").click();
  await page.getByTestId("import-commit").click();
  await page.getByTestId("tab-records").click();
  await expect(page.getByTestId("page-status")).toContainText("Стр. 1 · 12");
  await page.getByTestId("page-next").click();
  await expect(page.getByTestId("page-status")).toContainText("Стр. 2 · 12");
  await page.getByTestId("record-search").fill("c1");
  await page.getByTestId("record-search").press("Enter");
  await expect(page.getByTestId("page-status")).toContainText("Стр. 1");
  await expect(page.getByTestId("records-table")).toContainText("c1");
  await expect(page.getByTestId("records-table")).not.toContainText("c8");
});

test("ввод без Enter не меняет таблицу, Enter в дате записи не применяет поиск", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await expect(page.getByTestId("records-table")).toContainText("KZ");
  await page.getByTestId("record-search").fill("Рос");
  await page.getByTestId("page-header").click();
  await expect(page.getByTestId("records-table")).toContainText("KZ");
  await expect(page.getByTestId("records-table")).toContainText("RU");
  await expect(page.getByTestId("page-status")).toContainText("5 записей");

  const name = uniqueName("ui_enterdate");
  await createDictionary(page, { name, historized: false, fields: "typed" });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("A-1");
  await page.getByTestId("field-name").fill("Альфа");
  await page.getByTestId("field-qty").fill("1");
  await page.getByTestId("field-active").fill("да");
  await page.getByTestId("field-released").fill("10.06.2024");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("A-1");
  await page.getByTestId("record-search").fill("нет-такой-записи");
  await openCreatePanel(page);
  await page.getByTestId("field-released").fill("10.06.2024");
  await page.getByTestId("field-released").press("Enter");
  await expect(page.getByTestId("records-table")).toContainText("A-1");
  await expect(page.getByTestId("records-no-match")).toHaveCount(0);
  await expect(page.getByTestId("page-status")).toContainText("1 записей");
});

test("устаревший ETag показывает ошибку 412", async ({ browser }) => {
  const first = await browser.newPage();
  const second = await browser.newPage();
  await login(first, "admin", "admin");
  await login(second, "admin", "admin");
  const name = uniqueName("ui_etag");
  await createDictionary(first, { name, historized: false });
  await second.reload();
  await expect(second.getByTestId("app-shell")).toBeVisible();
  await openDictionary(second, name);
  await expect(second.getByTestId("page-status")).toContainText("0 записей");
  await openCreatePanel(first);
  await first.getByTestId("field-code").fill("E-1");
  await first.getByTestId("field-name").fill("Первый");
  await first.getByTestId("record-insert").click();
  await expect(first.getByTestId("records-table")).toContainText("E-1");
  await openCreatePanel(second);
  await second.getByTestId("field-code").fill("E-2");
  await second.getByTestId("field-name").fill("Второй");
  await second.getByTestId("record-insert").click();
  await expect(second.getByTestId("records-table")).toContainText("E-2");
  await expect(second.getByTestId("records-table")).toContainText("E-1");
  await first.reload();
  await expect(first.getByTestId("app-shell")).toBeVisible();
  await openDictionary(first, name);
  await second.reload();
  await expect(second.getByTestId("app-shell")).toBeVisible();
  await openDictionary(second, name);
  await clickRowAction(first, "record-edit", 0);
  await first.getByTestId("field-name").fill("Первый-A");
  await clickRowAction(second, "record-edit", 0);
  await second.getByTestId("field-name").fill("Первый-B");
  await first.getByTestId("record-save").click();
  await expect(first.getByTestId("records-table")).toContainText("Первый-A");
  await second.getByTestId("record-save").click();
  await expect(second.getByTestId("record-error-summary")).toContainText(
    "Данные устарели: справочник уже изменён. Обновите страницу и повторите действие.",
  );
  await first.close();
  await second.close();
});

test("ошибка abc в целом поле без FieldType", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_typeerr");
  await createDictionary(page, { name, historized: false, fields: "typed" });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("A-1");
  await page.getByTestId("field-name").fill("Альфа");
  await page.getByTestId("field-qty").fill("abc");
  await page.getByTestId("field-active").fill("да");
  await page.getByTestId("field-released").fill("10.06.2024");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("record-error-summary")).toContainText(
    "целое число",
  );
  await expect(page.getByTestId("field-qty-error")).toContainText(
    "целое число",
  );
  await expect(page.locator("body")).not.toContainText("FieldType.");
  await expect(page.getByTestId("record-panel")).not.toContainText("FieldType");

  await page.getByTestId("field-qty").fill("3");
  await page.getByTestId("field-active").fill("maybe");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("record-error-summary")).toContainText(
    "да или нет",
  );
  await expect(page.getByTestId("field-active-error")).toContainText(
    "да или нет",
  );
  await expect(page.locator("body")).not.toContainText("FieldType.");
});

test("ответ 500 показывает русский текст и Повторить", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "currencies");
  await fulfillServerError(page, "countries", 500);
  await openCountriesFromCatalog(page);
  await expect(page.getByTestId("records-error")).toContainText(
    "Сервис временно недоступен. Повторите попытку.",
  );
  await expect(page.locator("body")).not.toContainText("Internal Server Error");
  await expect(page.getByTestId("records-retry")).toBeVisible();
  await expect(page.getByTestId("records-retry")).toHaveText("Повторить");
  await expectSettledTable(page);

  await page.unroute("**/api/v1/dictionaries/countries/records?**");
  await page.getByTestId("records-retry").click();
  await expect(page.getByTestId("records-table")).toContainText("Россия");
  await expect(page.getByTestId("records-error")).toHaveCount(0);
  await expectSettledTable(page);
});

test("загрузка списка без нуля записей, со status и aria-busy", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "currencies");
  await delayRecordList(page, "countries", 2000);
  await openCountriesFromCatalog(page);
  await expectLoadingChrome(page);
  await expect(page.getByTestId("records-table")).toContainText("Россия");
  await expectSettledTable(page);
  await expect(page.getByTestId("page-status")).toContainText("5 записей");
});

test("пустой справочник во время загрузки не показывает пустое состояние", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_loadempty");
  await createDictionary(page, { name, historized: false });
  await expect(page.getByTestId("records-empty")).toBeVisible();
  await delayRecordList(page, name, 2000);
  await openDictionary(page, "countries");
  await openCatalog(page);
  await page.getByTestId(`dict-link-${name}`).click();
  await expectLoadingChrome(page);
  await expect(page.getByTestId("records-empty")).toBeVisible();
  await expect(page.getByTestId("page-status")).toContainText("0 записей");
  await expectSettledTable(page);
});

test("ответ 502 ведёт себя как 500", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "currencies");
  await fulfillServerError(page, "countries", 502);
  await openCountriesFromCatalog(page);
  await expect(page.getByTestId("records-error")).toContainText(
    "Сервис временно недоступен. Повторите попытку.",
  );
  await expect(page.locator("body")).not.toContainText("Internal Server Error");
  await expect(page.getByTestId("records-retry")).toBeVisible();
  await expectSettledTable(page);
});

test("обрыв сети сохраняет свой текст и даёт Повторить", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "currencies");
  await page.route("**/api/v1/dictionaries/countries/records?**", (route) => {
    if (route.request().method() !== "GET") return route.continue();
    return route.abort();
  });
  await openCountriesFromCatalog(page);
  await expect(page.getByTestId("records-error")).toContainText(
    "Сервис недоступен. Повторите попытку позже.",
  );
  await expect(page.getByTestId("records-error")).not.toContainText(
    "Сервис временно недоступен",
  );
  await expect(page.getByTestId("records-retry")).toBeVisible();
  await expectSettledTable(page);

  await page.unroute("**/api/v1/dictionaries/countries/records?**");
  await page.getByTestId("records-retry").click();
  await expect(page.getByTestId("records-table")).toContainText("Россия");
  await expect(page.getByTestId("records-error")).toHaveCount(0);
});

test("неверная дата среза снимает индикатор загрузки", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "products");
  await expect(page.getByTestId("records-table")).toContainText("Ставка 4");
  await chooseOption(page, "as-of-mode", "datetime");
  await page.getByTestId("as-of-dttm").fill("not-a-date");
  await expect(page.getByTestId("records-loading")).toHaveCount(0);
  await expect(page.getByTestId("records-table")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(page.getByTestId("records-table")).toContainText("Ставка 4");
});

test("на экране нет Internal Server Error и FieldType", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "currencies");
  await fulfillServerError(page, "countries", 500);
  await openCountriesFromCatalog(page);
  await expect(page.getByTestId("records-error")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Internal Server Error");
  await expect(page.locator("body")).not.toContainText("FieldType.");
  await page.unroute("**/api/v1/dictionaries/countries/records?**");
});

test("ошибка 500 и загрузка проходят axe в обеих темах на 1440 и 390", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "currencies");
  await fulfillServerError(page, "countries", 500);
  await openCountriesFromCatalog(page);
  await expect(page.getByTestId("records-retry")).toBeVisible();
  for (const theme of ["ops", "dark"] as const) {
    await chooseTheme(page, theme);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.getByTestId("records-retry")).toBeVisible();
    await expectNoCriticalAxe(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId("records-retry")).toBeVisible();
    await expect(page.getByTestId("records-error")).toBeVisible();
    await expectNoCriticalAxe(page);
  }
});

test("на 390 Повторить и Загрузка видны и нажимаются", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  await openDictionary(page, "currencies");
  await delayRecordList(page, "countries", 2000);
  await openCountriesFromCatalog(page);
  const loading = page.getByTestId("records-loading");
  await expect(loading).toBeVisible();
  const loadingBox = await loading.boundingBox();
  expect(loadingBox).not.toBeNull();
  expect(loadingBox!.x + loadingBox!.width).toBeLessThanOrEqual(390);
  await expect(page.getByTestId("records-table")).toContainText("Россия");
  await page.unroute("**/api/v1/dictionaries/countries/records?**");

  await fulfillServerError(page, "countries", 500);
  await page.getByTestId("apply-filters").click();
  const retry = page.getByTestId("records-retry");
  await expect(retry).toBeVisible();
  const retryBox = await retry.boundingBox();
  expect(retryBox).not.toBeNull();
  expect(retryBox!.width).toBeGreaterThanOrEqual(24);
  expect(retryBox!.height).toBeGreaterThanOrEqual(24);
  expect(retryBox!.x + retryBox!.width).toBeLessThanOrEqual(390);
  await page.unroute("**/api/v1/dictionaries/countries/records?**");
  await retry.click();
  await expect(page.getByTestId("records-table")).toContainText("Россия");
});
