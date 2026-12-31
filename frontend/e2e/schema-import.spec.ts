import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./fixtures";
import fs from "node:fs";
import {
  chooseOption,
  chooseTheme,
  createDictionary,
  login,
  uniqueName,
  waitForSettledUi,
  writeTemp,
  writeXlsx,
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

async function previewCsv(page: Page, file: string) {
  await page.getByTestId("tab-import").click();
  await page.getByTestId("import-file").setInputFiles(file);
  await page.getByTestId("import-preview").click();
  await expect(page.getByTestId("import-preview-rows")).toBeVisible();
}

test("эволюция схемы: добавление, описание и отказ для обязательного поля", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_schema");
  await createDictionary(page, { name, historized: false });
  await page.getByTestId("tab-schema").click();
  await page.getByTestId("schema-add-field").click();
  await page.getByTestId("schema-name-2").fill("note");
  await page.getByTestId("schema-doc-1").fill("Новое описание");
  await page.getByTestId("save-schema").click();
  await page.getByTestId("tab-records").click();
  await expect(page.getByRole("columnheader", { name: "note" })).toBeVisible();

  await page.getByTestId("tab-schema").click();
  await page.getByTestId("schema-add-field").click();
  await page.getByTestId("schema-name-3").fill("must");
  await page.getByTestId("schema-required-3").click();
  await page.getByTestId("save-schema").click();
  await expect(page.getByTestId("schema-error")).toContainText(
    "необязательным",
  );
});

test("импорт CSV и XLSX, негативные файлы и экспорт с экранированием", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_imp");
  await createDictionary(page, { name, historized: false });
  await page.getByTestId("tab-import").click();

  const good = writeTemp(`${name}.csv`, "code,name\nA-1,=1+1\n");
  await page.getByTestId("import-file").setInputFiles(good);
  await page.getByTestId("import-preview").click();
  await expect(page.getByTestId("import-preview-rows")).toContainText("1");
  await page.getByTestId("import-validate").click();
  await expect(page.getByTestId("import-validation")).toContainText(
    "ошибок: 0",
  );
  await page.getByTestId("import-commit").click();
  await expect(page.getByTestId(`dict-link-${name}`)).toContainText("1");
  await page.getByTestId("tab-records").click();
  await expect(page.getByTestId("records-table")).toContainText("=1+1");

  const downloadPromise = page.waitForEvent("download");
  await page.getByTestId("export-csv").click();
  const download = await downloadPromise;
  const csv = fs.readFileSync(await download.path()!, "utf8");
  expect(csv).toContain("'=1+1");

  await page.getByTestId("tab-import").click();
  const xlsx = writeXlsx(`${name}.xlsx`, [{ code: "B-2", name: "Книга" }]);
  await page.getByTestId("import-file").setInputFiles(xlsx);
  await page.getByTestId("import-preview").click();
  await chooseOption(page, "import-mode", "append");
  await page.getByTestId("import-commit").click();
  await page.getByTestId("tab-records").click();
  await expect(page.getByTestId("records-table")).toContainText("B-2");

  await page.getByTestId("tab-import").click();
  await page
    .getByTestId("import-file")
    .setInputFiles(writeTemp("empty.csv", ""));
  await page.getByTestId("import-preview").click();
  await expect(page.getByTestId("import-error")).toBeVisible();

  await page
    .getByTestId("import-file")
    .setInputFiles(writeTemp("notes.txt", "code,name\n"));
  await page.getByTestId("import-preview").click();
  await expect(page.getByTestId("import-error")).toBeVisible();

  await page
    .getByTestId("import-file")
    .setInputFiles(writeTemp("bad.csv", 'code,name\n"unterminated'));
  await page.getByTestId("import-preview").click();
  await expect(page.getByTestId("import-error")).toContainText(
    "Не удалось прочитать файл",
  );
  await expect(page.getByTestId("import-preview-rows")).toHaveCount(0);

  await page
    .getByTestId("import-file")
    .setInputFiles(writeTemp("missing.csv", "code\nC-3\n"));
  await page.getByTestId("import-preview").click();
  await page.getByTestId("import-validate").click();
  await expect(page.getByTestId("import-validation")).toContainText("ошибок:");

  await page
    .getByTestId("import-file")
    .setInputFiles(writeTemp("dup.csv", "code,name\nD-1,One\nD-1,Two\n"));
  await page.getByTestId("import-preview").click();
  await page.getByTestId("import-validate").click();
  await expect(page.getByTestId("import-validation")).toContainText("ошибок:");

  const huge = writeTemp("huge.csv", `code,name\n${"x".repeat(5_000_100)}`);
  await page.getByTestId("import-file").setInputFiles(huge);
  await page.getByTestId("import-preview").click();
  await expect(page.getByTestId("import-error")).toBeVisible();

  await page.getByTestId("import-file").setInputFiles(good);
  await page.getByTestId("import-preview").click();
  await expect(page.getByTestId("import-preview-rows")).toBeVisible();
  await page.getByTestId("import-cancel").click();
  await expect(page.getByTestId("import-preview-rows")).toHaveCount(0);
});

test("импорт даты ДД.ММ.ГГГГ проходит проверку и показывает toast", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_impru");
  await createDictionary(page, { name, historized: false, fields: "typed" });
  const file = writeTemp(
    `${name}.csv`,
    "code,name,qty,active,released\nR-1,Русская,1,true,10.06.2024\n",
  );
  await previewCsv(page, file);
  await page.getByTestId("import-validate").click();
  await expect(page.getByTestId("import-validation")).toContainText(
    "ошибок: 0",
  );
  await page.getByTestId("import-commit").click();
  await expect(page.getByText("Импорт выполнен")).toBeVisible();
  await page.getByTestId("tab-records").click();
  await expect(page.getByTestId("records-table")).toContainText("R-1");
  await expect(page.getByTestId("records-table")).toContainText("10.06.2024");
});

test("импорт отклоняет несуществующие и чужие формы даты", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_impbad");
  await createDictionary(page, { name, historized: false, fields: "typed" });
  const cases = [
    ["31.02.2024", "B-1"],
    ["2024-13-01", "B-2"],
    ["20240610", "B-3"],
    ["2024-W24-1", "B-4"],
    ["10/06/2024", "B-5"],
    ["06/10/2024", "B-6"],
    ["вчера", "B-7"],
  ] as const;
  for (const [released, code] of cases) {
    const file = writeTemp(
      `${name}-${code}.csv`,
      `code,name,qty,active,released\n${code},Плохо,1,true,${released}\n`,
    );
    await previewCsv(page, file);
    await page.getByTestId("import-validate").click();
    await expect(page.getByTestId("import-validation")).toContainText(
      "ошибок: 1",
    );
    await expect(page.getByText(/Строка 1:/)).toBeVisible();
    await expect(page.getByTestId("import-validation")).not.toContainText(
      "undefined",
    );
  }
});

test("ошибки импорта дат проходят axe в обеих темах на 1440 и 390", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_impaxe");
  await createDictionary(page, { name, historized: false, fields: "typed" });
  const file = writeTemp(
    `${name}.csv`,
    "code,name,qty,active,released\nA-1,Плохо,1,true,31.02.2024\n",
  );
  for (const size of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await previewCsv(page, file);
    await page.getByTestId("import-validate").click();
    await expect(page.getByTestId("import-validation")).toContainText(
      "ошибок: 1",
    );
    await chooseTheme(page, "ops");
    await expectNoCriticalAxe(page);
    await chooseTheme(page, "dark");
    await expect(page.locator("html")).toHaveClass(/dark/);
    await expectNoCriticalAxe(page);
    await chooseTheme(page, "ops");
  }
});
