import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";
import {
  chooseTheme,
  createDictionary,
  login,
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

test("заголовок страницы держит главное действие и отделяет удаление", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await expect(page.getByTestId("page-header")).toContainText("Страны");
  await expect(page.getByTestId("page-header")).toContainText("SCD1");
  await expect(page.getByTestId("page-header")).toContainText("countries");
  await expect(page.getByTestId("add-record")).toBeEnabled();
  await expect(page.getByTestId("page-history")).toBeVisible();
  await expect(page.getByTestId("page-import")).toBeEnabled();
  await expect(page.getByTestId("export-csv")).toBeVisible();
  await expect(page.getByTestId("export-xlsx")).toBeVisible();
  await expect(page.getByTestId("delete-dictionary")).toBeEnabled();
  await page.getByTestId("add-record").click();
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await expect(page.getByTestId("field-code")).toBeFocused();
  await page.getByTestId("record-cancel").click();
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await page.getByTestId("page-history").click();
  await expect(page.getByTestId("history-current")).toBeVisible();
  await page.getByTestId("add-record").click();
  await expect(page.getByTestId("tab-records")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByTestId("field-code")).toBeFocused();
});

test("узкий экран сохраняет действия заголовка", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await expect(page.getByTestId("add-record")).toBeVisible();
  await expect(page.getByTestId("export-xlsx")).toBeVisible();
  await expect(page.getByTestId("delete-dictionary")).toBeVisible();
  await expect(page.getByTestId("records-table")).toBeVisible();
});

test("наблюдатель видит причину ограничений и не видит удаление таблицы", async ({
  page,
}) => {
  await login(page, "viewer", "viewer");
  await openDictionary(page, "countries");
  await expect(page.getByTestId("viewer-readonly")).toHaveText(
    "Просмотр, поиск и выгрузка доступны. Изменение записей недоступно.",
  );
  await expect(page.getByTestId("add-record")).toBeDisabled();
  await expect(page.getByTestId("add-record")).toHaveAttribute(
    "aria-describedby",
    "viewer-readonly",
  );
  await expect(page.getByTestId("delete-dictionary")).toHaveCount(0);
  await expect(page.getByTestId("page-import")).toBeDisabled();
  await expect(page.getByTestId("page-import")).toHaveAttribute(
    "aria-describedby",
    "import-denied",
  );
  await expect(page.getByTestId("import-denied")).toHaveText(
    "Импорт недоступен для этой роли.",
  );
  await expect(page.getByTestId("export-csv")).toBeVisible();
  await expect(page.getByTestId("export-xlsx")).toBeVisible();
});

test("редактор не видит удаление таблицы", async ({ page }) => {
  await login(page, "editor", "editor");
  await openDictionary(page, "countries");
  await expect(page.getByTestId("add-record")).toBeEnabled();
  await expect(page.getByTestId("delete-dictionary")).toHaveCount(0);
  await expect(page.getByTestId("page-import")).toBeEnabled();
});

async function openFirstSnapshot(page: import("@playwright/test").Page) {
  await page.getByTestId("tab-history").click();
  await expect(page.getByTestId("snapshot-open").first()).toBeVisible();
  await page.getByTestId("snapshot-open").first().click();
  await expect(page.getByTestId("records-table")).toBeVisible();
}

async function returnToCurrentSnapshot(page: import("@playwright/test").Page) {
  await page.getByTestId("tab-history").click();
  await page.getByTestId("history-current").click();
  await expect(page.getByTestId("records-table")).toBeVisible();
}

test("снимок отключает добавление записи и показывает причину", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_snapadd");
  await createDictionary(page, { name, historized: true });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("S-1");
  await page.getByTestId("field-name").fill("Снимок");
  await page.getByTestId("effective-at").fill("10.06.2024 08:00");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("S-1");
  await openFirstSnapshot(page);
  await expect(page.getByTestId("add-record")).toBeDisabled();
  await expect(page.getByTestId("snapshot-readonly")).toHaveText(
    "Открыт снимок. Добавление записей недоступно.",
  );
  await expect(page.getByTestId("add-record")).toHaveAttribute(
    "aria-describedby",
    "snapshot-readonly",
  );
  await page.getByTestId("add-record").click({ force: true });
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
});

test("viewer в снимке сохраняет причину роли", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_snapview");
  await createDictionary(page, { name, historized: true });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("S-1");
  await page.getByTestId("field-name").fill("Снимок");
  await page.getByTestId("effective-at").fill("10.06.2024 08:00");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("S-1");

  await login(page, "viewer", "viewer");
  await openDictionary(page, name);
  await openFirstSnapshot(page);
  await expect(page.getByTestId("add-record")).toBeDisabled();
  await expect(page.getByTestId("viewer-readonly")).toHaveText(
    "Просмотр, поиск и выгрузка доступны. Изменение записей недоступно.",
  );
  await expect(page.getByTestId("add-record")).toHaveAttribute(
    "aria-describedby",
    "viewer-readonly",
  );
  await expect(page.getByTestId("snapshot-readonly")).toHaveText(
    "Открыт снимок. Добавление записей недоступно.",
  );
  await page.getByTestId("add-record").click({ force: true });
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
});

test("после возврата к текущей версии admin снова добавляет запись", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_snapback");
  await createDictionary(page, { name, historized: true });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("S-1");
  await page.getByTestId("field-name").fill("Снимок");
  await page.getByTestId("effective-at").fill("10.06.2024 08:00");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("S-1");
  await openFirstSnapshot(page);
  await expect(page.getByTestId("add-record")).toBeDisabled();
  await returnToCurrentSnapshot(page);
  await expect(page.getByTestId("snapshot-readonly")).toHaveCount(0);
  await expect(page.getByTestId("add-record")).toBeEnabled();
  await page.getByTestId("add-record").click();
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await page.getByTestId("record-cancel").click();
  await expect(page.getByTestId("record-panel")).toHaveCount(0);

  await openFirstSnapshot(page);
  for (const theme of ["ops", "dark"] as const) {
    await chooseTheme(page, theme);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expectNoCriticalAxe(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId("add-record")).toBeVisible();
    await expect(page.getByTestId("snapshot-readonly")).toBeVisible();
    await expectNoCriticalAxe(page);
  }
});

test("заголовок страницы проходит axe в обеих темах", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await expectNoCriticalAxe(page);
  await chooseTheme(page, "dark");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect
    .poll(async () =>
      page
        .getByTestId("add-record")
        .evaluate((node) => getComputedStyle(node).backgroundColor),
    )
    .toBe("rgb(30, 159, 233)");
  await expectNoCriticalAxe(page);
});
