import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";
import {
  chooseOption,
  clickRowAction,
  confirmAction,
  createDictionary,
  login,
  openCatalog,
  openCreatePanel,
  openDictionary,
  uniqueName,
  waitForSettledUi,
  writeTemp,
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

async function expectTarget(locator: import("@playwright/test").Locator) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(24);
  expect(box!.height).toBeGreaterThanOrEqual(24);
  return box!;
}

async function seedTwo(page: import("@playwright/test").Page) {
  const name = uniqueName("ui_bulk");
  await createDictionary(page, { name, historized: false });
  for (const [code, title] of [
    ["B-1", "Первая"],
    ["B-2", "Вторая"],
  ] as const) {
    await openCreatePanel(page);
    await page.getByTestId("field-code").fill(code);
    await page.getByTestId("field-name").fill(title);
    await page.getByTestId("record-insert").click();
    await expect(page.getByTestId("records-table")).toContainText(code);
  }
  return name;
}

async function readDownload(page: import("@playwright/test").Page) {
  const downloadPromise = page.waitForEvent("download");
  await page.getByTestId("bulk-export").click();
  const download = await downloadPromise;
  const path = await download.path();
  const text = await import("node:fs").then((fs) =>
    fs.readFileSync(path || "", "utf8"),
  );
  return { filename: download.suggestedFilename(), text };
}

test("выбор строк открывает пакетную панель и выгружает CSV", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = await seedTwo(page);
  await expect(page.getByTestId("bulk-bar")).toHaveCount(0);
  await page.getByTestId("select-record-B-1").click();
  await page.getByTestId("select-record-B-2").click();
  await expect(page.getByTestId("bulk-count")).toHaveText("Выбрано: 2");
  await expect(page.getByTestId("bulk-count")).toHaveAttribute(
    "role",
    "status",
  );
  await expect(page.getByTestId("record-actions").first()).toBeDisabled();
  await expect(page.getByTestId("bulk-export")).toHaveText("Экспорт выбранных");
  await expect(page.getByTestId("bulk-delete")).toHaveText("Удалить выбранные");
  const file = await readDownload(page);
  expect(file.filename).toBe(`${name}-selected.csv`);
  expect(file.text).toContain("B-1");
  expect(file.text).toContain("B-2");
  await page.getByTestId("bulk-clear").click();
  await expect(page.getByTestId("bulk-bar")).toHaveCount(0);
  await expect(page.getByTestId("record-actions").first()).toBeEnabled();
});

test("шапка выбирает страницу и пакетное удаление подтверждается", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await seedTwo(page);
  await page.getByTestId("select-all-records").click();
  await expect(page.getByTestId("bulk-count")).toHaveText("Выбрано: 2");
  await expect(page.getByTestId("select-all-records")).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await page.getByTestId("bulk-delete").click();
  await expect(page.getByRole("alertdialog")).toContainText(
    "Удалить выбранные записи?",
  );
  await expect(page.getByRole("alertdialog")).toContainText(
    "Будут удалены выбранные записи: 2.",
  );
  await expect(page.getByTestId("delete-key")).toHaveCount(0);
  await confirmAction(page, false);
  await expect(page.getByTestId("records-table")).toContainText("B-1");
  await expect(page.getByTestId("bulk-count")).toHaveText("Выбрано: 2");
  await page.getByTestId("bulk-delete").click();
  await confirmAction(page, true);
  await expect(page.getByTestId("page-status")).toContainText("0 записей");
  await expect(page.getByTestId("bulk-bar")).toHaveCount(0);
});

test("частичный выбор, mixed, Space и снятие последней строки", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await seedTwo(page);
  await expectTarget(page.getByTestId("select-all-records"));
  await expectTarget(page.getByTestId("select-record-B-1"));
  await page.getByTestId("select-record-B-1").click();
  await expect(page.getByTestId("bulk-count")).toHaveText("Выбрано: 1");
  await expect(page.getByTestId("select-all-records")).toHaveAttribute(
    "aria-checked",
    "mixed",
  );
  await page.getByTestId("select-all-records").click();
  await expect(page.getByTestId("bulk-count")).toHaveText("Выбрано: 2");
  await page.getByTestId("select-all-records").click();
  await expect(page.getByTestId("bulk-bar")).toHaveCount(0);

  await page.getByTestId("select-record-B-1").focus();
  await page.keyboard.press("Space");
  await expect(page.getByTestId("bulk-count")).toHaveText("Выбрано: 1");
  await page.getByTestId("select-record-B-1").click();
  await expect(page.getByTestId("bulk-bar")).toHaveCount(0);

  await page.getByTestId("select-all-records").focus();
  await page.keyboard.press("Space");
  await expect(page.getByTestId("bulk-count")).toHaveText("Выбрано: 2");
  await expectTarget(page.getByTestId("bulk-export"));
  await expectTarget(page.getByTestId("bulk-delete"));
  await expectTarget(page.getByTestId("bulk-clear"));
});

test("CSV берёт только выбранные видимые столбцы, кавычки и формулу", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_bulkcsv");
  await createDictionary(page, { name, historized: false });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("C-1");
  await page.getByTestId("field-name").fill('Имя, "кавычка"');
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("C-1");
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("C-2");
  await page.getByTestId("field-name").fill("=SUM(1)");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("C-2");

  await page.getByTestId("select-record-C-1").click();
  const quoted = await readDownload(page);
  expect(quoted.text).toContain("C-1");
  expect(quoted.text).not.toContain("C-2");
  expect(quoted.text).toContain('"Имя, ""кавычка"""');

  await page.getByTestId("bulk-clear").click();
  await page.getByTestId("select-record-C-2").click();
  const formula = await readDownload(page);
  expect(formula.text).toContain("'=SUM(1)");

  await page.getByTestId("columns-menu").click();
  await page.getByTestId("column-toggle-name").click();
  await page.keyboard.press("Escape");
  await page.getByTestId("bulk-clear").click();
  await page.getByTestId("select-record-C-1").click();
  const hidden = await readDownload(page);
  expect(hidden.text.split("\n")[0]).toBe("code");
  expect(hidden.text).toContain("C-1");
});

test("составной ключ, поиск, страница и пустой справочник", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const empty = uniqueName("ui_bulkempty");
  await createDictionary(page, { name: empty, historized: false });
  await expect(page.getByTestId("records-empty")).toBeVisible();
  await expect(page.getByTestId("select-all-records")).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await expect(page.getByTestId("bulk-bar")).toHaveCount(0);

  const composite = uniqueName("ui_bulkpk");
  await openCatalog(page);
  await page.getByTestId("create-dictionary").click();
  await page.getByTestId("dict-name").fill(composite);
  await page.getByTestId("dict-title").fill(composite);
  await chooseOption(page, "dict-historized", "scd1");
  await page.getByTestId("schema-pk-1").check();
  await page.getByTestId("create-submit").click();
  await openDictionary(page, composite);
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("K-1");
  await page.getByTestId("field-name").fill("Ключ");
  await page.getByTestId("record-insert").click();
  await page.getByTestId("select-record-K-1 / Ключ").click();
  await expect(page.getByTestId("bulk-count")).toHaveText("Выбрано: 1");

  const paged = uniqueName("ui_bulkpage");
  await createDictionary(page, { name: paged, historized: false });
  const lines = ["code,name"];
  for (let index = 1; index <= 12; index += 1)
    lines.push(`c${index},Name ${index}`);
  const file = writeTemp(`${paged}.csv`, lines.join("\n"));
  await page.getByTestId("tab-import").click();
  await page.getByTestId("import-file").setInputFiles(file);
  await page.getByTestId("import-preview").click();
  await page.getByTestId("import-commit").click();
  await page.getByTestId("tab-records").click();
  await expect(page.getByTestId("page-status")).toContainText("12 записей");
  await page.getByTestId("select-record-c1").click();
  await expect(page.getByTestId("bulk-bar")).toBeVisible();
  await page.getByTestId("page-next").click();
  await expect(page.getByTestId("page-status")).toContainText("Стр. 2");
  await expect(page.getByTestId("bulk-bar")).toHaveCount(0);

  await openDictionary(page, "countries");
  await page.getByTestId("select-record-AM").click();
  await expect(page.getByTestId("bulk-bar")).toBeVisible();
  await page.getByTestId("record-search").fill("Рос");
  await page.getByTestId("apply-filters").click();
  await expect(page.getByTestId("records-table")).toContainText("Россия");
  await expect(page.getByTestId("bulk-bar")).toHaveCount(0);
});

test("редактор удаляет выбранные, снимок и SCD2", async ({ page }) => {
  await login(page, "editor", "editor");
  await openDictionary(page, "countries");
  await page.getByTestId("select-record-AM").click();
  await expect(page.getByTestId("bulk-delete")).toBeEnabled();
  await page.getByTestId("bulk-clear").click();

  await page.getByTestId("user-menu").click();
  await page.getByTestId("logout").click();
  await expect(page.locator("#username")).toBeVisible();
  await login(page, "admin", "admin");
  const name = uniqueName("ui_bulksnap");
  await createDictionary(page, { name, historized: true });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("S-1");
  await page.getByTestId("field-name").fill("Снимок");
  await page.getByTestId("effective-at").fill("10.06.2024 08:00");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("S-1");
  await page.getByTestId("select-record-S-1").click();
  await page.getByTestId("effective-at").fill("10.06.2024 09:00");
  await page.getByTestId("bulk-delete").click();
  await confirmAction(page, true);
  await expect(page.getByTestId("records-table")).not.toContainText("S-1");

  const snap = uniqueName("ui_bulksnap2");
  await createDictionary(page, { name: snap, historized: true });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("S-2");
  await page.getByTestId("field-name").fill("Живая");
  await page.getByTestId("effective-at").fill("10.06.2024 10:00");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("S-2");
  await page.getByTestId("tab-history").click();
  await expect(page.getByTestId("snapshot-open").first()).toBeVisible();
  await page.getByTestId("snapshot-open").first().click();
  await expect(page.getByTestId("records-table")).toContainText("S-2");
  await page.getByTestId("select-record-S-2").click();
  await expect(page.getByTestId("bulk-export")).toBeEnabled();
  await expect(page.getByTestId("bulk-delete")).toBeDisabled();
});

test("наблюдатель выгружает выбранные строки и не удаляет их", async ({
  page,
}) => {
  await login(page, "viewer", "viewer");
  await openDictionary(page, "countries");
  await page.getByTestId("select-record-AM").click();
  await expect(page.getByTestId("bulk-export")).toBeEnabled();
  await expect(page.getByTestId("bulk-delete")).toBeDisabled();
  await expect(page.getByTestId("record-actions").first()).toBeDisabled();
  await expect(page.getByTestId("viewer-readonly")).toHaveText(
    "Просмотр, поиск и выгрузка доступны. Изменение записей недоступно.",
  );
});

test("отмена, Escape, одиночное удаление и обрыв DELETE", async ({ page }) => {
  await login(page, "admin", "admin");
  await seedTwo(page);
  await page.getByTestId("select-all-records").click();
  await page.getByTestId("bulk-delete").click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.getByTestId("records-table")).toContainText("B-1");
  await expect(page.getByTestId("bulk-count")).toHaveText("Выбрано: 2");
  await page.getByTestId("bulk-clear").click();

  await clickRowAction(page, "record-delete");
  await expect(page.getByTestId("delete-key")).toBeVisible();
  await page.getByTestId("confirm-cancel").click();

  await page.getByTestId("delete-dictionary").click();
  await expect(page.getByTestId("delete-key")).toHaveCount(0);
  await page.getByTestId("confirm-cancel").click();

  await page.getByTestId("select-all-records").click();
  let deletes = 0;
  await page.route("**/api/v1/dictionaries/*/records", (route) => {
    if (route.request().method() === "DELETE") {
      deletes += 1;
      if (deletes >= 2) return route.abort();
    }
    return route.continue();
  });
  await page.getByTestId("bulk-delete").click();
  await confirmAction(page, true);
  await expect(page.getByTestId("records-error")).toContainText(
    "Сервис недоступен",
  );
  await expect(page.getByTestId("records-table")).not.toContainText("B-1");
  await expect(page.getByTestId("records-table")).toContainText("B-2");
  await expect(page.getByTestId("bulk-bar")).toHaveCount(0);
  await page.unroute("**/api/v1/dictionaries/*/records");
});

test("axe панели и диалога в обеих темах на 1440 и 390", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await page.getByTestId("select-record-AM").click();
  await expect(page.getByTestId("bulk-bar")).toBeVisible();
  for (const theme of ["ops", "dark"] as const) {
    await page
      .getByTestId(theme === "dark" ? "theme-dark" : "theme-ops")
      .click();
    if (theme === "dark")
      await expect(page.locator("html")).toHaveClass(/dark/);
    else await expect(page.locator("html")).not.toHaveClass(/dark/);
    for (const size of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(size);
      await expect(page.getByTestId("bulk-bar")).toBeVisible();
      await expect(page.getByTestId("select-record-AM")).toBeVisible();
      await expect(page.getByTestId("bulk-export")).toBeVisible();
      await expect(page.getByTestId("bulk-delete")).toBeVisible();
      await expect(page.getByTestId("bulk-clear")).toBeVisible();
      const bar = await page.getByTestId("bulk-bar").boundingBox();
      expect(bar).not.toBeNull();
      expect(bar!.x + bar!.width).toBeLessThanOrEqual(size.width);
      await expectNoCriticalAxe(page);
      await page.getByTestId("bulk-delete").click();
      await expect(page.getByRole("alertdialog")).toBeVisible();
      await expectNoCriticalAxe(page);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
    }
  }
  await page.getByTestId("theme-ops").click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
});
