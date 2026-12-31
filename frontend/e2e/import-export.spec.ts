import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./fixtures";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  chooseOption,
  chooseTheme,
  clickRowAction,
  createDictionary,
  login,
  openCreatePanel,
  openDictionary,
  uniqueName,
  waitForSettledUi,
  writeTemp,
  writeXlsx,
  writeXlsxDateCells,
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

async function previewFile(page: Page, file: string) {
  await page.getByTestId("tab-import").click();
  await page.getByTestId("import-file").setInputFiles(file);
  await page.getByTestId("import-preview").click();
  await expect(page.getByTestId("import-preview-rows")).toBeVisible();
}

async function expectCommitRowErrors(page: Page) {
  await expect(page.getByTestId("import-validation")).toBeVisible();
  await expect(page.getByTestId("import-validation")).toContainText(
    "Принято: 0, ошибок: 1",
  );
  await expect(page.getByText("Строка 1: плохо")).toBeVisible();
  await expect(page.getByTestId("import-validation")).not.toContainText(
    "undefined",
  );
  await expect(page.getByTestId("import-error")).toHaveCount(0);
}

function readXlsx(file: string): string {
  return execFileSync(
    "uv",
    [
      "run",
      "python",
      "-c",
      `import pandas as pd; print(pd.read_excel(${JSON.stringify(file)}).to_csv(index=False))`,
    ],
    { cwd: path.resolve("..", "backend"), encoding: "utf8" },
  );
}

test("замена CSV и XLSX, ошибки строк и формулы во входном файле", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_repl");
  await createDictionary(page, { name, historized: false, fields: "typed" });
  await page.getByTestId("tab-import").click();

  const first = writeTemp(
    `${name}-a.csv`,
    "code,name,qty,active,released\nA-1,=SUM(1),2,true,2024-06-10\nA-2,Второй,3,false,2024-06-11\n",
  );
  await page.getByTestId("import-file").setInputFiles(first);
  await page.getByTestId("import-preview").click();
  await page.getByTestId("import-commit").click();
  await page.getByTestId("tab-records").click();
  await expect(page.getByTestId("records-table")).toContainText("=SUM(1)");

  await page.getByTestId("tab-import").click();
  const replacement = writeTemp(
    `${name}-b.csv`,
    "code,name,qty,active,released\nB-1,Замена,4,true,2024-07-01\n",
  );
  await page.getByTestId("import-file").setInputFiles(replacement);
  await page.getByTestId("import-preview").click();
  await chooseOption(page, "import-mode", "replace");
  await page.getByTestId("import-commit").click();
  await page.getByTestId("tab-records").click();
  await expect(page.getByTestId("records-table")).toContainText("B-1");
  await expect(page.getByTestId("records-table")).not.toContainText("A-1");

  await page.getByTestId("tab-import").click();
  const book = writeXlsx(`${name}.xlsx`, [
    {
      code: "C-1",
      name: "Книга",
      qty: "5",
      active: "true",
      released: "2024-08-01",
    },
  ]);
  await page.getByTestId("import-file").setInputFiles(book);
  await page.getByTestId("import-preview").click();
  await chooseOption(page, "import-mode", "replace");
  await page.getByTestId("import-commit").click();
  await page.getByTestId("tab-records").click();
  await expect(page.getByTestId("records-table")).toContainText("C-1");
  await expect(page.getByTestId("records-table")).not.toContainText("B-1");

  await page.getByTestId("tab-import").click();
  const bad = writeTemp(
    `${name}-bad.csv`,
    "code,name,qty,active,released\nD-1,Плохо,abc,true,2024-08-01\n",
  );
  await page.getByTestId("import-file").setInputFiles(bad);
  await page.getByTestId("import-preview").click();
  await page.getByTestId("import-validate").click();
  await expect(page.getByTestId("import-validation")).toContainText(
    "ошибок: 1",
  );
  await expect(page.getByText(/Строка \d+:/)).toBeVisible();
});

test("смена сопоставления колонок импорта", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_map");
  await createDictionary(page, { name, historized: false });
  await page.getByTestId("tab-import").click();
  const file = writeTemp(`${name}.csv`, "код,название\nM-1,Карта\n");
  await page.getByTestId("import-file").setInputFiles(file);
  await page.getByTestId("import-preview").click();
  await chooseOption(page, "import-map-код", "code");
  await chooseOption(page, "import-map-название", "name");
  await page.getByTestId("import-commit").click();
  await page.getByTestId("tab-records").click();
  await expect(page.getByTestId("records-table")).toContainText("M-1");
  await expect(page.getByTestId("records-table")).toContainText("Карта");
});

test("замена SCD2 закрывает пропавшие ключи, Excel экранирует формулу", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_scd2imp");
  await createDictionary(page, { name, historized: true });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("H-1");
  await page.getByTestId("field-name").fill("Оставить");
  await page.getByTestId("effective-at").fill("10.06.2024 08:00");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("H-1");
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("H-2");
  await page.getByTestId("field-name").fill("=1+1");
  await page.getByTestId("effective-at").fill("10.06.2024 08:00");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("H-2");
  await expect(page.getByTestId("page-status")).toContainText("2 записей");

  await page.getByTestId("tab-import").click();
  const file = writeTemp(`${name}.csv`, "code,name\nH-1,Оставить\n");
  await page.getByTestId("import-file").setInputFiles(file);
  await page.getByTestId("import-preview").click();
  await chooseOption(page, "import-mode", "replace");
  await page.getByTestId("import-effective-at").fill("11.06.2024 08:00");
  await page.getByTestId("import-commit").click();
  await page.getByTestId("tab-records").click();
  await expect(page.getByTestId("records-table")).toContainText("H-1");
  await expect(page.getByTestId("records-table")).not.toContainText("H-2");

  await clickRowAction(page, "record-versions");
  await expect(page.getByTestId("record-history")).toBeVisible();
  await page.getByTestId("history-close").click();

  const downloadPromise = page.waitForEvent("download");
  await page.getByTestId("export-xlsx").click();
  const download = await downloadPromise;
  const saved = download.suggestedFilename();
  const target = `/tmp/${saved}`;
  await download.saveAs(target);
  const csv = readXlsx(target);
  expect(csv.split("\n")[0]).toBe("code,name");
  expect(csv).toContain("H-1,Оставить");
  expect(csv).not.toContain("H-2");
  expect(fs.existsSync(target)).toBeTruthy();

  const formulaName = uniqueName("ui_xlsx");
  await createDictionary(page, { name: formulaName, historized: false });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("X-1");
  await page.getByTestId("field-name").fill("=1+1");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("=1+1");
  const excelPromise = page.waitForEvent("download");
  await page.getByTestId("export-xlsx").click();
  const excel = await excelPromise;
  const excelPath = `/tmp/${excel.suggestedFilename()}`;
  await excel.saveAs(excelPath);
  expect(readXlsx(excelPath)).toContain("'=1+1");
});

test("обрыв CSV и Excel показывает ошибку выгрузки", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await page.route("**/export?**", (route) => route.abort());
  await page.getByTestId("export-csv").click();
  await expect(page.getByTestId("page-error")).toContainText(
    /Сервис недоступен|Не удалось выгрузить/,
  );
  await expect(page.getByTestId("records-table")).toContainText("Россия");
  await page.getByTestId("export-xlsx").click();
  await expect(page.getByTestId("page-error")).toContainText(
    /Сервис недоступен|Не удалось выгрузить/,
  );
  await page.unroute("**/export?**");
  const downloadPromise = page.waitForEvent("download");
  await page.getByTestId("export-csv").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/countries\.csv$/);
});

test("импорт ISO-даты и смешанного файла принимается", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_impiso");
  await createDictionary(page, { name, historized: false, fields: "typed" });
  const iso = writeTemp(
    `${name}-iso.csv`,
    "code,name,qty,active,released\nI-1,ISO,1,true,2024-06-10\n",
  );
  await previewFile(page, iso);
  await page.getByTestId("import-validate").click();
  await expect(page.getByTestId("import-validation")).toContainText(
    "ошибок: 0",
  );
  await page.getByTestId("import-commit").click();
  await expect(page.getByText("Импорт выполнен")).toBeVisible();
  await page.getByTestId("tab-records").click();
  await expect(page.getByTestId("records-table")).toContainText("10.06.2024");

  const mixed = writeTemp(
    `${name}-mix.csv`,
    "code,name,qty,active,released\nI-2,Смесь,1,true,2024-06-11\nI-3,Смесь2,1,false,12.06.2024\n",
  );
  await previewFile(page, mixed);
  await page.getByTestId("import-validate").click();
  await expect(page.getByTestId("import-validation")).toContainText(
    "ошибок: 0",
  );
  await page.getByTestId("import-commit").click();
  await expect(page.getByText("Импорт выполнен")).toBeVisible();
  await page.getByTestId("tab-records").click();
  await expect(page.getByTestId("records-table")).toContainText("I-2");
  await expect(page.getByTestId("records-table")).toContainText("I-3");
  await expect(page.getByTestId("records-table")).toContainText("11.06.2024");
  await expect(page.getByTestId("records-table")).toContainText("12.06.2024");
});

test("импорт XLSX с ячейкой даты Excel принимается", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_impxl");
  await createDictionary(page, { name, historized: false, fields: "typed" });
  const book = writeXlsxDateCells(`${name}.xlsx`, [
    {
      code: "X-1",
      name: "Книга",
      qty: "5",
      active: "true",
      released: "2024-06-10",
    },
  ]);
  await previewFile(page, book);
  await page.getByTestId("import-validate").click();
  await expect(page.getByTestId("import-validation")).toContainText(
    "ошибок: 0",
  );
  await page.getByTestId("import-commit").click();
  await expect(page.getByText("Импорт выполнен")).toBeVisible();
  await page.getByTestId("tab-records").click();
  await expect(page.getByTestId("records-table")).toContainText("X-1");
  await expect(page.getByTestId("records-table")).toContainText("10.06.2024");
});

test("загрузка без проверки показывает строки ошибок текущего ответа", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_impcommit");
  await createDictionary(page, { name, historized: false, fields: "typed" });
  const bad = writeTemp(
    `${name}.csv`,
    "code,name,qty,active,released\nD-1,Плохо,1,true,31.02.2024\n",
  );
  await previewFile(page, bad);
  await page.getByTestId("import-commit").click();
  await expect(page.getByTestId("import-validation")).toBeVisible();
  await expect(page.getByTestId("import-validation")).toContainText(
    "Принято: 0, ошибок: 1",
  );
  await expect(page.getByText(/Строка 1:/)).toBeVisible();
  await expect(page.getByTestId("import-validation")).not.toContainText(
    "undefined",
  );
  await expect(page.getByTestId("import-error")).toHaveCount(0);
  await expect(page.getByText("Импорт содержит ошибки")).toHaveCount(0);
});

test("хелпер commit читает details.errors и не читает errors.errors", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_impshape");
  await createDictionary(page, { name, historized: false, fields: "typed" });
  const file = writeTemp(
    `${name}.csv`,
    "code,name,qty,active,released\nS-1,Форма,1,true,10.06.2024\n",
  );
  await previewFile(page, file);

  await page.route("**/import/commit", async (route) => {
    await route.fulfill({
      status: 422,
      contentType: "application/problem+json",
      body: JSON.stringify({
        detail: "Импорт содержит ошибки",
        errors: { errors: [{ row: 1, message: "плохо" }] },
      }),
    });
  });
  await page.getByTestId("import-commit").click();
  await expect(page.getByTestId("import-error")).toBeVisible();
  await expect(page.getByText("Строка 1: плохо")).toHaveCount(0);
  await page.unroute("**/import/commit");

  await page.route("**/import/commit", async (route) => {
    await route.fulfill({
      status: 422,
      contentType: "application/problem+json",
      body: JSON.stringify({
        detail: "Импорт содержит ошибки",
        details: { errors: [{ row: 1, message: "плохо" }] },
      }),
    });
  });
  await page.getByTestId("import-commit").click();
  await expectCommitRowErrors(page);
  await page.unroute("**/import/commit");
});

test("commit без строк ошибок оставляет import-error", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_imperr");
  await createDictionary(page, { name, historized: false, fields: "typed" });
  const file = writeTemp(
    `${name}.csv`,
    "code,name,qty,active,released\nE-1,Ошибка,1,true,10.06.2024\n",
  );
  await previewFile(page, file);
  await page.route("**/import/commit", async (route) => {
    await route.fulfill({
      status: 422,
      contentType: "application/problem+json",
      body: JSON.stringify({
        detail: "Файл импорта отклонён",
      }),
    });
  });
  await page.getByTestId("import-commit").click();
  await expect(page.getByTestId("import-error")).toContainText(
    "Файл импорта отклонён",
  );
  await expect(page.getByTestId("import-validation")).toHaveCount(0);
  await expect(page.getByText("undefined")).toHaveCount(0);
});

test("обрыв предпросмотра, проверки и загрузки импорта показывает одно сетевое сообщение", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_impnet");
  await createDictionary(page, { name, historized: false });
  const file = writeTemp(`${name}.csv`, "code,name\nN-1,Сеть\n");
  await page.getByTestId("tab-import").click();
  await page.getByTestId("import-file").setInputFiles(file);

  await page.route("**/import/preview", (route) => route.abort());
  await page.getByTestId("import-preview").click();
  await expect(page.getByTestId("import-error")).toHaveText(
    "Сервис недоступен. Повторите попытку позже.",
  );
  await expect(page.getByTestId("import-preview-rows")).toHaveCount(0);
  await page.unroute("**/import/preview");

  await previewFile(page, file);
  await page.route("**/import/validate", (route) => route.abort());
  await page.getByTestId("import-validate").click();
  await expect(page.getByTestId("import-error")).toHaveText(
    "Сервис недоступен. Повторите попытку позже.",
  );
  await page.unroute("**/import/validate");

  await page.route("**/import/commit", (route) => route.abort());
  await page.getByTestId("import-commit").click();
  await expect(page.getByTestId("import-error")).toHaveText(
    "Сервис недоступен. Повторите попытку позже.",
  );
  await expect(page.getByText("Импорт выполнен")).toHaveCount(0);
  await page.unroute("**/import/commit");
});

test("сетевая ошибка импорта проходит axe в обеих темах на 1440 и 390", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_impnetaxe");
  await createDictionary(page, { name, historized: false });
  const file = writeTemp(`${name}.csv`, "code,name\nA-1,Сеть\n");
  await page.getByTestId("tab-import").click();
  await page.getByTestId("import-file").setInputFiles(file);
  await page.route("**/import/preview", (route) => route.abort());

  for (const size of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await page.getByTestId("import-preview").click();
    await expect(page.getByTestId("import-error")).toHaveText(
      "Сервис недоступен. Повторите попытку позже.",
    );
    await chooseTheme(page, "ops");
    await expectNoCriticalAxe(page);
    await chooseTheme(page, "dark");
    await expect(page.locator("html")).toHaveClass(/dark/);
    await expectNoCriticalAxe(page);
    await chooseTheme(page, "ops");
  }
  await page.unroute("**/import/preview");
});

test("на 390 импорт дат показывает проверку и Загрузить", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  const name = uniqueName("ui_imp390");
  await createDictionary(page, { name, historized: false, fields: "typed" });
  const file = writeTemp(
    `${name}.csv`,
    "code,name,qty,active,released\nN-1,Узкий,1,true,10.06.2024\n",
  );
  await previewFile(page, file);
  await expect(page.getByTestId("import-validate")).toBeVisible();
  await expect(page.getByTestId("import-commit")).toBeVisible();
  await page.getByTestId("import-validate").click();
  await expect(page.getByTestId("import-validation")).toContainText(
    "ошибок: 0",
  );
  await page.getByTestId("import-commit").click();
  await expect(page.getByText("Импорт выполнен")).toBeVisible();
  await chooseTheme(page, "dark");
  await expectNoCriticalAxe(page);
});
