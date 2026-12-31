import { expect, test, type Page } from "./fixtures";
import {
  chooseOption,
  clickRowAction,
  confirmRecordDelete,
  createDictionary,
  login,
  openCatalog,
  openCreatePanel,
  openDictionary,
  uniqueName,
} from "./helpers";

function moscowDateRu(date = new Date()) {
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}

function moscowMomentRu(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const read = (type: string) =>
    parts.find((part) => part.type === type)?.value || "";
  return `${read("day")}.${read("month")}.${read("year")} ${read("hour")}:${read("minute")}`;
}

async function historyColumnIndex(page: Page, name: string) {
  const header = page
    .getByTestId("record-history")
    .getByRole("columnheader", { name });
  return header.evaluate((node) =>
    Array.from(node.parentElement?.children || []).indexOf(node),
  );
}

async function createDayKeyDictionary(page: Page, name: string) {
  await openCatalog(page);
  await page.getByTestId("create-dictionary").click();
  await expect(page.getByTestId("dict-schema")).toBeVisible();
  await page.getByTestId("dict-name").fill(name);
  await page.getByTestId("dict-title").fill(name);
  await chooseOption(page, "dict-historized", "scd2");
  await page.getByTestId("schema-name-0").fill("day");
  await page.getByTestId("schema-name-1").fill("title");
  await page.getByTestId("create-submit").click();
  await openDictionary(page, name);
}

test("история версий, срез на дату и логическое удаление", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "products");
  await clickRowAction(page, "record-versions");
  await expect(page.getByTestId("record-history")).toContainText("Ставка 1");
  await expect(page.getByTestId("record-history")).toContainText("Ставка 4");
  await page.getByTestId("history-by-day").click();
  await expect(page.getByTestId("record-history")).toContainText("Ставка 4");
  await page.getByTestId("history-close").click();

  await page.getByTestId("as-of-date").fill("2024-06-10");
  await expect(page.getByTestId("records-table")).toContainText("Ставка 4");
  await page.getByTestId("as-of-date").fill("2024-01-01");
  await expect(page.getByTestId("page-status")).toContainText("0 записей");
  await page.getByTestId("as-of-date").fill("10.06.2024");
  await expect(page.getByTestId("records-table")).toContainText("Ставка 4");
});

test("внутридневные правки, одинаковая метка и удаление в истории", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_hist");
  await createDictionary(page, { name, historized: true });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("H-1");
  await page.getByTestId("field-name").fill("Первая");
  await page.getByTestId("effective-at").fill("10.06.2024 08:00");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("Первая");

  await clickRowAction(page, "record-edit");
  await page.getByTestId("field-name").fill("Вторая");
  await page.getByTestId("effective-at").fill("10.06.2024 12:00");
  await page.getByTestId("record-save").click();
  await expect(page.getByTestId("records-table")).toContainText("Вторая");

  await clickRowAction(page, "record-edit");
  await page.getByTestId("field-name").fill("Третья");
  await page.getByTestId("effective-at").fill("10.06.2024 12:00");
  await page.getByTestId("record-save").click();
  await expect(page.getByTestId("record-error-summary")).toContainText(
    "той же меткой",
  );

  await page.getByTestId("as-of-date").fill("2024-06-10");
  await expect(page.getByTestId("records-table")).toContainText("Вторая");

  await page.getByTestId("record-cancel").click();
  await page.getByTestId("confirm-accept").click();
  await clickRowAction(page, "record-delete");
  await page.getByTestId("delete-effective-at").fill("10.06.2024 18:00");
  await confirmRecordDelete(page, "H-1", true);
  await expect(page.getByTestId("page-status")).toContainText("0 записей");
  await chooseOption(page, "as-of-mode", "datetime");
  await page.getByTestId("as-of-dttm").fill("10.06.2024 13:00");
  await page.getByTestId("record-actions").click();
  await expect(page.getByTestId("record-versions")).toBeVisible();
  await page.getByTestId("record-versions").click();
  await expect(
    page.getByTestId("record-history").getByRole("columnheader", {
      name: "deleted_flg",
    }),
  ).toBeVisible();
  await expect(
    page.getByTestId("record-history").locator("tbody tr").last(),
  ).toContainText("true");
  const deletedHeader = page
    .getByTestId("record-history")
    .getByRole("columnheader", { name: "deleted_flg" });
  const deletedIndex = await deletedHeader.evaluate((node) =>
    Array.from(node.parentElement?.children || []).indexOf(node),
  );
  await expect(
    page
      .getByTestId("record-history")
      .locator("tbody tr")
      .last()
      .locator("td")
      .nth(deletedIndex),
  ).toHaveText("true");
});

test("будущая версия скрыта в текущем срезе и видна на будущий момент", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_future_seed");
  await createDictionary(page, { name, historized: true });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("F-1");
  await page.getByTestId("field-name").fill("Прошлое");
  await page.getByTestId("effective-at").fill("10.06.2024 11:00");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("Прошлое");
  await clickRowAction(page, "record-edit");
  await page.getByTestId("field-name").fill("Будущее");
  await page.getByTestId("effective-at").fill("01.01.2099 03:00");
  await page.getByTestId("record-save").click();
  await expect(page.getByTestId("records-table")).toContainText("Прошлое");
  await expect(page.getByTestId("records-table")).not.toContainText("Будущее");
  await expect(page.getByTestId("records-table")).toContainText(
    "10.06.2024 11:00",
  );
  await chooseOption(page, "as-of-mode", "datetime");
  await page.getByTestId("as-of-dttm").fill("01.01.2099 03:00");
  await page.getByTestId("apply-filters").click();
  await expect(page.getByTestId("records-table")).toContainText("Будущее");
  await expect(page.getByTestId("records-table")).toContainText(
    "01.01.2099 03:00",
  );
});

test("обрыв истории по дням показывает ошибку в панели версий", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "products");
  await clickRowAction(page, "record-versions");
  await expect(page.getByTestId("record-history")).toContainText("Ставка 4");
  await page.route("**/records/history?**", (route) => {
    if (route.request().url().includes("granularity=day")) return route.abort();
    return route.continue();
  });
  await page.getByTestId("history-by-day").click();
  await expect(page.getByTestId("record-history")).toBeVisible();
  await expect(page.getByTestId("record-history")).toContainText(
    "Сервис недоступен",
  );
  await expect(page.getByTestId("record-history")).toContainText("Ставка 4");
  await page.unroute("**/records/history?**");
  await page.getByTestId("history-by-day").click();
  await expect(page.getByTestId("record-history")).toContainText("Ставка 4");
});

test("открытый интервал SCD2 показывает бессрочно", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "products");
  await expect(page.getByTestId("records-table")).toContainText("бессрочно");
  await expect(page.getByTestId("records-table")).not.toContainText("10000");
  const openCell = page
    .getByTestId("records-table")
    .locator("tbody tr")
    .filter({ hasText: "A-1" })
    .getByText("бессрочно");
  await expect(openCell).toBeVisible();
  await expect(openCell).toHaveAttribute("title", /01\.01\.10000|9999-12-31/);
  await clickRowAction(page, "record-versions");
  await expect(page.getByTestId("record-history")).toContainText("бессрочно");
});

test("по дням показывает День из конверта без дублей версии", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "products");
  const dayResponse = page.waitForResponse(
    (response) =>
      response.url().includes("/records/history") &&
      response.url().includes("granularity=day") &&
      response.ok(),
  );
  await clickRowAction(page, "record-versions");
  await expect(page.getByTestId("record-history")).toContainText("Ставка 1");
  await expect(page.getByTestId("record-history")).toContainText("Ставка 4");
  await page.getByTestId("history-by-day").click();
  const payload = (await (await dayResponse).json()) as Array<{
    day?: string;
    record?: { title?: string };
  }>;
  expect(payload.length).toBeGreaterThan(0);
  expect(payload.every((item) => item.day && item.record)).toBeTruthy();
  expect(payload[0]?.record?.title).toBeTruthy();
  const history = page.getByTestId("record-history");
  await expect(
    history.getByRole("columnheader", { name: "День" }),
  ).toBeVisible();
  await expect(history.getByText("Ставка 4")).toHaveCount(1);
  await expect(history.getByText("Ставка 1")).toHaveCount(0);
  await expect(history).toContainText("10.06.2024");
  await page.getByTestId("history-show-versions").click();
  await expect(history.getByRole("columnheader", { name: "День" })).toHaveCount(
    0,
  );
  await expect(history).toContainText("Ставка 1");
  await expect(history).toContainText("Ставка 4");
  await page.getByTestId("history-close").click();
  await expect(page.getByTestId("record-history")).toHaveCount(0);
});

test("закрытый интервал остаётся датой, один день без диапазона", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "products");
  await clickRowAction(page, "record-versions");
  const history = page.getByTestId("record-history");
  await expect(history).toContainText("Ставка 1");
  const toIndex = await historyColumnIndex(page, "valid_to_dttm");
  const closed = history.locator("tbody tr").first().locator("td").nth(toIndex);
  await expect(closed).not.toHaveText("бессрочно");
  await expect(closed).toHaveText(/\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}/);
  await page.getByTestId("history-close").click();

  const name = uniqueName("ui_oneday");
  await createDictionary(page, { name, historized: true });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("D-1");
  await page.getByTestId("field-name").fill("Один день");
  const started = new Date(Date.now() - 60_000);
  const today = moscowDateRu(started);
  await page.getByTestId("effective-at").fill(moscowMomentRu(started));
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("Один день");
  await clickRowAction(page, "record-versions");
  await page.getByTestId("history-by-day").click();
  await expect(
    page
      .getByTestId("record-history")
      .getByRole("columnheader", { name: "День" }),
  ).toBeVisible();
  const dayIndex = await historyColumnIndex(page, "День");
  const dayCell = page
    .getByTestId("record-history")
    .locator("tbody tr")
    .first()
    .locator("td")
    .nth(dayIndex);
  await expect(dayCell).toHaveText(today);
  await expect(dayCell).not.toContainText("–");
});

test("удаление и повторное создание не сдвигает даты дней", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_gap");
  await createDictionary(page, { name, historized: true });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("G-1");
  await page.getByTestId("field-name").fill("Первая");
  await page.getByTestId("effective-at").fill("09.06.2024 09:00");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("Первая");
  await clickRowAction(page, "record-delete");
  await page.getByTestId("delete-effective-at").fill("10.06.2024 12:00");
  await confirmRecordDelete(page, "G-1", true);
  await expect(page.getByTestId("page-status")).toContainText("0 записей");
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("G-1");
  await page.getByTestId("field-name").fill("Вторая");
  await page.getByTestId("effective-at").fill("12.06.2024 09:00");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("Вторая");
  await clickRowAction(page, "record-versions");
  await page.getByTestId("history-by-day").click();
  const history = page.getByTestId("record-history");
  await expect(
    history.getByRole("columnheader", { name: "День" }),
  ).toBeVisible();
  await expect(history).toContainText("09.06.2024");
  await expect(history).toContainText("12.06.2024");
  await expect(history).not.toContainText("10.06.2024");
  await expect(history).not.toContainText("11.06.2024");
});

test("справочник с ключом day сохраняет ключ и дату среза", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_daypk");
  await createDayKeyDictionary(page, name);
  await openCreatePanel(page);
  await page.getByTestId("field-day").fill("2024-01-01");
  await page.getByTestId("field-title").fill("Ключ дня");
  await page.getByTestId("effective-at").fill("09.06.2024 09:00");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("2024-01-01");
  await clickRowAction(page, "record-versions");
  await page.getByTestId("history-by-day").click();
  const history = page.getByTestId("record-history");
  await expect(
    history.getByRole("columnheader", { name: "День" }),
  ).toBeVisible();
  const dayIndex = await historyColumnIndex(page, "day");
  const sliceIndex = await historyColumnIndex(page, "День");
  const row = history.locator("tbody tr").first();
  await expect(row.locator("td").nth(dayIndex)).toHaveText("2024-01-01");
  await expect(row.locator("td").nth(sliceIndex)).toContainText("09.06.2024");
  await expect(row.locator("td").nth(dayIndex)).not.toHaveText("2024-06-09");
  await page.getByTestId("history-show-versions").click();
  await expect(history).toContainText("2024-01-01");
  await expect(history).toContainText("Ключ дня");
});

test("пустой дневной ответ всё ещё открывает версии", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_sameday");
  await createDictionary(page, { name, historized: true });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("S-1");
  await page.getByTestId("field-name").fill("Короткая");
  await page.getByTestId("effective-at").fill("10.06.2024 09:00");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("Короткая");
  await clickRowAction(page, "record-delete");
  await page.getByTestId("delete-effective-at").fill("10.06.2024 18:00");
  await confirmRecordDelete(page, "S-1", true);
  await expect(page.getByTestId("page-status")).toContainText("0 записей");
  await chooseOption(page, "as-of-mode", "datetime");
  await page.getByTestId("as-of-dttm").fill("10.06.2024 12:00");
  await expect(page.getByTestId("records-table")).toContainText("Короткая");
  await expect(page.getByTestId("records-table")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await clickRowAction(page, "record-versions");
  await expect(page.getByTestId("record-history")).toContainText("Короткая");
  await page.getByTestId("history-by-day").click();
  await expect(page.getByTestId("record-history")).not.toContainText(
    "Короткая",
  );
  await expect(page.getByTestId("history-show-versions")).toBeVisible();
  await page.getByTestId("history-show-versions").click();
  await expect(page.getByTestId("record-history")).toContainText("Короткая");
});

test("свои колонки end_dttm тоже показывают бессрочно", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_end");
  await openCatalog(page);
  await page.getByTestId("create-dictionary").click();
  await page.getByTestId("dict-name").fill(name);
  await page.getByTestId("dict-title").fill(name);
  await chooseOption(page, "dict-historized", "scd2");
  await chooseOption(page, "validity-preset", "start_end");
  await page.getByTestId("create-submit").click();
  await openDictionary(page, name);
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("E-1");
  await page.getByTestId("field-name").fill("Свой конец");
  await page.getByTestId("effective-at").fill("10.06.2024 08:00");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("бессрочно");
  await expect(page.getByTestId("records-table")).not.toContainText("10000");
  await expect(
    page.getByRole("columnheader", { name: "end_dttm" }),
  ).toBeVisible();
});

test("на экране SCD2 нет 01.01.10000 и по дням без колонки День", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "products");
  await expect(page.getByTestId("records-table")).toContainText("Ставка 4");
  await expect(page.getByTestId("records-table")).not.toContainText(
    "01.01.10000",
  );
  await expect(page.locator("body")).not.toContainText("01.01.10000");
  await clickRowAction(page, "record-versions");
  await page.getByTestId("history-by-day").click();
  await expect(
    page
      .getByTestId("record-history")
      .getByRole("columnheader", { name: "День" }),
  ).toBeVisible();
  await expect(page.getByTestId("record-history")).not.toContainText(
    "01.01.10000",
  );
});

test("версия внутри одного дня не появляется в по дням", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_intraday");
  await createDictionary(page, { name, historized: true });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("I-1");
  await page.getByTestId("field-name").fill("Внутри дня");
  await page.getByTestId("effective-at").fill("10.06.2024 09:00");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("Внутри дня");
  await clickRowAction(page, "record-delete");
  await page.getByTestId("delete-effective-at").fill("10.06.2024 18:00");
  await confirmRecordDelete(page, "I-1", true);
  await chooseOption(page, "as-of-mode", "datetime");
  await page.getByTestId("as-of-dttm").fill("10.06.2024 12:00");
  await expect(page.getByTestId("records-table")).toContainText("Внутри дня");
  await expect(page.getByTestId("records-table")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await page.getByTestId("record-actions").click();
  await expect(page.getByTestId("record-versions")).toBeVisible();
  await page.getByTestId("record-versions").click();
  await expect(page.getByTestId("record-history")).toContainText("Внутри дня");
  await page.getByTestId("history-by-day").click();
  await expect(
    page
      .getByTestId("record-history")
      .getByRole("columnheader", { name: "День" }),
  ).toBeVisible();
  await expect(page.getByTestId("record-history")).not.toContainText(
    "Внутри дня",
  );
});

test("на 390 панель версий показывает бессрочно и День", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  await openDictionary(page, "products");
  await expect(page.getByTestId("records-table")).toContainText("бессрочно");
  await clickRowAction(page, "record-versions");
  await expect(page.getByTestId("record-history")).toBeVisible();
  await page.getByTestId("history-by-day").click();
  await expect(
    page
      .getByTestId("record-history")
      .getByRole("columnheader", { name: "День" }),
  ).toBeVisible();
  await expect(page.getByTestId("history-show-versions")).toBeVisible();
  await page.getByTestId("history-show-versions").click();
  await expect(page.getByTestId("record-history")).toContainText("Ставка 4");
});
