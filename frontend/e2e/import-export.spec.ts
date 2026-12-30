import { expect, test } from "./fixtures";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  chooseOption,
  clickRowAction,
  createDictionary,
  login,
  openCreatePanel,
  openDictionary,
  uniqueName,
  writeTemp,
  writeXlsx,
} from "./helpers";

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
