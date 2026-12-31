import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./fixtures";
import {
  chooseTheme,
  clickRowAction,
  closeRecordPanel,
  createDictionary,
  login,
  openCreatePanel,
  openDictionary,
  uniqueName,
  waitForSettledUi,
} from "./helpers";

const VIEWER_VIEW = "Просмотр записи. Изменение недоступно.";
const SNAPSHOT_VIEW =
  "Открыт старый снимок, запись доступна только для просмотра.";
const ROW_HINT = "Enter — открыть запись";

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

async function seedRecord(
  page: Page,
  options: { historized?: boolean; code?: string; title?: string } = {},
) {
  const name = uniqueName("ui_rowclk");
  await createDictionary(page, {
    name,
    historized: Boolean(options.historized),
  });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill(options.code ?? "R-1");
  await page.getByTestId("field-name").fill(options.title ?? "Строка");
  if (options.historized) {
    await page.getByTestId("effective-at").fill("10.06.2024 08:00");
  }
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText(
    options.code ?? "R-1",
  );
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  return name;
}

async function addRecord(
  page: Page,
  code: string,
  title: string,
  historized = false,
) {
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill(code);
  await page.getByTestId("field-name").fill(title);
  if (historized) {
    await page.getByTestId("effective-at").fill("10.06.2024 08:00");
  }
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText(code);
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
}

function recordRow(page: Page, text?: string) {
  const rows = page.getByTestId("record-row");
  return text ? rows.filter({ hasText: text }) : rows.first();
}

async function expectRowContract(page: Page) {
  const row = recordRow(page);
  await expect(row).toBeVisible();
  await expect(row).toHaveAttribute("tabindex", "0");
  await expect(row).not.toHaveAttribute("aria-label");
  await expect(row).not.toHaveAttribute("aria-haspopup");
  await expect(row).not.toHaveAttribute("role", "button");
  await expect(row).toHaveAttribute("aria-describedby", "record-row-hint");
  await expect(page.locator("#record-row-hint")).toHaveCount(1);
  await expect(page.locator("#record-row-hint")).toHaveText(ROW_HINT);
  await expect(page.locator("tbody #record-row-hint")).toHaveCount(0);
  await expect(
    page.locator("[data-testid='record-row'] #record-row-hint"),
  ).toHaveCount(0);
}

async function openRowByCell(page: Page, text?: string) {
  const row = recordRow(page, text);
  await expect(row).toBeVisible();
  await row.getByRole("cell").nth(1).click();
  await expect(page.getByTestId("record-panel")).toBeVisible();
  return row;
}

async function openSnapshot(page: Page) {
  await page.getByTestId("tab-history").click();
  await expect(page.getByTestId("snapshot-open").first()).toBeVisible();
  await page.getByTestId("snapshot-open").first().click();
  await expect(page.getByTestId("records-table")).toBeVisible();
  await expect(page.getByTestId("snapshot-banner")).toBeVisible();
}

async function expectViewerPanel(page: Page) {
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await expect(page.getByTestId("record-panel")).toContainText(VIEWER_VIEW);
  await expect(page.getByTestId("field-code")).toBeDisabled();
  await expect(page.getByTestId("field-name")).toBeDisabled();
  await expect(page.getByTestId("record-save")).toHaveCount(0);
  await expect(page.getByTestId("record-insert")).toHaveCount(0);
  await expect(page.getByTestId("record-panel-close")).toBeVisible();
  await expect(page.getByTestId("record-cancel")).toBeVisible();
}

async function expectSnapshotPanel(page: Page) {
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await expect(page.getByTestId("record-panel")).toContainText(SNAPSHOT_VIEW);
  await expect(page.getByTestId("field-code")).toBeDisabled();
  await expect(page.getByTestId("field-name")).toBeDisabled();
  await expect(page.getByTestId("record-save")).toHaveCount(0);
  await expect(page.getByTestId("record-insert")).toHaveCount(0);
}

test("строка открывает панель, имя из ячеек", async ({ page }) => {
  await login(page, "admin", "admin");
  await seedRecord(page);
  await expectRowContract(page);
  const row = recordRow(page);
  await expect(row).toHaveAccessibleName(/R-1/);
  await expect(row).toHaveAccessibleName(/Строка/);
  await expect(row).toHaveAccessibleDescription(ROW_HINT);
  await row.getByRole("cell").nth(1).click();
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await expect(page.getByTestId("field-name")).toHaveValue("Строка");
  await expect(page.getByTestId("field-name")).toBeEnabled();
  await expect(page.getByTestId("record-save")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await expect(row).toBeFocused();
  await row.press("Enter");
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(row).toBeFocused();
  await row.press(" ");
  await expect(page.getByTestId("record-panel")).toBeVisible();
});

test("кнопки панели после клика по строке: сохранить, отмена и закрыть", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await seedRecord(page);
  await expectRowContract(page);
  const row = await openRowByCell(page);
  await expect(page.getByTestId("record-save")).toBeEnabled();
  await page.getByTestId("field-name").fill("После строки");
  await page.getByTestId("record-save").click();
  await expect(page.getByTestId("records-table")).toContainText("После строки");
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await expect(recordRow(page, "R-1")).toBeFocused();

  await openRowByCell(page);
  await page.getByTestId("record-cancel").click();
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await expect(row).toBeFocused();

  await openRowByCell(page);
  await page.getByTestId("record-panel-close").click();
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await expect(recordRow(page)).toBeFocused();
});

test("редактор открывает правку кликом по строке", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = await seedRecord(page);
  await login(page, "editor", "editor");
  await openDictionary(page, name);
  await expectRowContract(page);
  await openRowByCell(page);
  await expect(page.getByTestId("field-name")).toBeEnabled();
  await expect(page.getByTestId("record-save")).toBeVisible();
  await page.getByTestId("record-cancel").click();
  await expect(recordRow(page)).toBeFocused();
});

test("меню Изменить по-прежнему открывает правку", async ({ page }) => {
  await login(page, "admin", "admin");
  await seedRecord(page);
  await expectRowContract(page);
  await clickRowAction(page, "record-edit");
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await expect(page.getByTestId("record-save")).toBeVisible();
  await closeRecordPanel(page);
  await expect(page.getByTestId("record-actions").first()).toBeFocused();
});

test("наблюдатель открывает просмотр без сохранения", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = await seedRecord(page);
  await login(page, "viewer", "viewer");
  await openDictionary(page, name);
  await expectRowContract(page);
  await page.getByTestId("record-actions").first().click();
  await expect(page.getByTestId("record-edit")).toBeDisabled();
  await page.keyboard.press("Escape");
  await openRowByCell(page);
  await expectViewerPanel(page);
  await page.getByTestId("record-cancel").click();
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await expect(recordRow(page)).toBeFocused();

  await openRowByCell(page);
  await expectViewerPanel(page);
  await page.getByTestId("record-panel-close").click();
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await expect(recordRow(page)).toBeFocused();
});

test("снимок открывает просмотр записи только для чтения", async ({ page }) => {
  await login(page, "admin", "admin");
  await seedRecord(page, { historized: true, code: "S-1", title: "Снимок" });
  await openSnapshot(page);
  await expectRowContract(page);
  await openRowByCell(page, "S-1");
  await expectSnapshotPanel(page);
  await page.getByTestId("record-panel-close").click();
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await expect(recordRow(page, "S-1")).toBeFocused();
  await expect(page.getByTestId("snapshot-banner")).toBeVisible();
  await expect(page.getByTestId("add-record")).toBeDisabled();
});

test("viewer после выхода из снимка получает фокус на tab-records", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = await seedRecord(page, {
    historized: true,
    code: "S-1",
    title: "Снимок",
  });
  await login(page, "viewer", "viewer");
  await openDictionary(page, name);
  await openSnapshot(page);
  await expectRowContract(page);
  await expect(page.getByTestId("snapshot-banner-current")).toBeVisible();
  await openRowByCell(page, "S-1");
  await expectSnapshotPanel(page);
  await page.getByTestId("record-cancel").click();
  await page.getByTestId("snapshot-banner-current").click();
  await expect(page.getByTestId("snapshot-banner")).toHaveCount(0);
  await expect(page.getByTestId("tab-records")).toBeFocused();
  await expect(page.getByTestId("add-record")).not.toBeFocused();
  await expect(page.getByTestId("add-record")).toBeDisabled();
  await openRowByCell(page, "S-1");
  await expectViewerPanel(page);
});

test("пробел по строке не прокручивает страницу", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  await seedRecord(page);
  for (const code of ["R-2", "R-3", "R-4", "R-5", "R-6", "R-7", "R-8"]) {
    await addRecord(page, code, `Строка ${code}`);
  }
  await expectRowContract(page);
  const row = recordRow(page, "R-8");
  await row.scrollIntoViewIfNeeded();
  await row.focus();
  const before = await page.evaluate(() => window.scrollY);
  await row.press(" ");
  await expect(page.getByTestId("record-panel")).toBeVisible();
  const after = await page.evaluate(() => window.scrollY);
  expect(after).toBe(before);
});

test("строка держит ключ записи, а не индекс", async ({ page }) => {
  await login(page, "admin", "admin");
  await seedRecord(page, { code: "A-1", title: "Альфа" });
  await addRecord(page, "B-2", "Бета");
  await expectRowContract(page);
  await page.getByTestId("sort-code").click();
  await expect(page.getByTestId("record-row").first()).toContainText("B-2");
  const beta = recordRow(page, "B-2");
  await beta.getByRole("cell").nth(1).click();
  await expect(page.getByTestId("field-name")).toHaveValue("Бета");
  await page.getByTestId("record-cancel").click();
  await expect(beta).toBeFocused();
  await expect(recordRow(page, "A-1")).not.toBeFocused();
});

test("фокус строки виден, курсор указателя", async ({ page }) => {
  await login(page, "admin", "admin");
  await seedRecord(page);
  await expectRowContract(page);
  const row = recordRow(page);
  await expect(row).toHaveCSS("cursor", "pointer");
  await row.focus();
  await expect(row).toBeFocused();
  const ring = await row.evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      outline: style.outlineStyle,
      shadow: style.boxShadow,
    };
  });
  expect(
    ring.outline !== "none" || (ring.shadow && ring.shadow !== "none"),
  ).toBeTruthy();
});

test("флажок, действия, пункт меню и выделенный текст не открывают панель", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await seedRecord(page);
  await expectRowContract(page);
  const row = recordRow(page);
  await page.getByTestId("select-record-R-1").click();
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await expect(page.getByTestId("bulk-count")).toHaveText("Выбрано: 1");
  await page.getByTestId("bulk-clear").click();

  await page.getByTestId("record-actions").click();
  await expect(page.getByTestId("record-edit")).toBeVisible();
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await page.getByTestId("record-edit").hover();
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  const menu = page
    .getByTestId("record-edit")
    .locator("xpath=ancestor::*[@data-slot='popover-content'][1]");
  const box = await menu.boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.click(
    (box as { x: number; y: number }).x + 4,
    (box as { y: number }).y + 4,
  );
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await row
    .getByRole("cell")
    .nth(2)
    .evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    });
  await row.getByRole("cell").nth(2).click();
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
});

test("Enter и Пробел на флажке и Действиях не открывают панель строки", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await seedRecord(page);
  await expectRowContract(page);
  const checkbox = page.getByTestId("select-record-R-1");
  await checkbox.focus();
  await checkbox.press("Enter");
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await checkbox.press(" ");
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  if ((await page.getByTestId("bulk-clear").count()) > 0) {
    await page.getByTestId("bulk-clear").click();
  }
  await expect(page.getByTestId("bulk-bar")).toHaveCount(0);

  const actions = page.getByTestId("record-actions");
  await expect(actions).toBeEnabled();
  await actions.focus();
  await actions.press("Enter");
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await actions.focus();
  await actions.press(" ");
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
});

test("на 390 клик по строке открывает панель", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  await seedRecord(page);
  await expectRowContract(page);
  await expect(page.getByTestId("record-row").first()).toBeVisible();
  await openRowByCell(page);
  await expect(page.getByTestId("record-save")).toBeVisible();
  const box = await page.getByTestId("record-panel").boundingBox();
  expect(box).not.toBeNull();
  expect((box?.width ?? 0) > 300).toBeTruthy();
  await page.getByTestId("record-panel-close").click();
  await expect(recordRow(page)).toBeFocused();
});

test("на 390 наблюдатель открывает просмотр строки", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  const name = await seedRecord(page);
  await login(page, "viewer", "viewer");
  await openDictionary(page, name);
  await expectRowContract(page);
  await openRowByCell(page);
  await expectViewerPanel(page);
  await expect(page.getByTestId("record-panel-close")).toBeVisible();
  await page.getByTestId("record-cancel").click();
  await expect(recordRow(page)).toBeFocused();
});

test("aria-label, aria-haspopup и role=button на строке не проходят", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await seedRecord(page);
  const row = recordRow(page);
  await expect(row).toHaveAttribute("aria-describedby", "record-row-hint");
  await expect(row).not.toHaveAttribute("aria-label");
  await expect(row).not.toHaveAttribute("aria-haspopup");
  await expect(row).not.toHaveAttribute("role", "button");
  await expect(page.locator("#record-row-hint")).toHaveCount(1);
  await expect(page.locator("tbody #record-row-hint")).toHaveCount(0);
});

test("наблюдатель без просмотра и с кнопкой Сохранить не проходит", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = await seedRecord(page);
  await login(page, "viewer", "viewer");
  await openDictionary(page, name);
  await expectRowContract(page);
  await openRowByCell(page);
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await expect(page.getByTestId("record-save")).toHaveCount(0);
  await expect(page.getByTestId("record-panel")).toContainText(VIEWER_VIEW);
  await expect(page.getByTestId("field-name")).toBeDisabled();
});

test("просмотр в снимке без кнопки Сохранить", async ({ page }) => {
  await login(page, "admin", "admin");
  await seedRecord(page, { historized: true, code: "S-1", title: "Снимок" });
  await openSnapshot(page);
  await expectRowContract(page);
  await openRowByCell(page, "S-1");
  await expectSnapshotPanel(page);
  await expect(page.getByTestId("snapshot-banner")).toBeVisible();
  await page.getByTestId("add-record").click({ force: true });
  await expect(page.getByTestId("record-panel")).toContainText(SNAPSHOT_VIEW);
});

test("клик по строке проходит axe в обеих темах на 1440 и 390", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await seedRecord(page);
  await expectRowContract(page);
  for (const theme of ["ops", "dark"] as const) {
    await chooseTheme(page, theme);
    if (theme === "dark") {
      await expect(page.locator("html")).toHaveClass(/dark/);
    } else {
      await expect(page.locator("html")).not.toHaveClass(/dark/);
    }
    for (const size of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(size);
      await openRowByCell(page);
      await expect(page.getByTestId("record-save")).toBeVisible();
      await expectNoCriticalAxe(page);
      await page.getByTestId("record-cancel").click();
      await expect(page.getByTestId("record-panel")).toHaveCount(0);
    }
  }
});

test("просмотр наблюдателя проходит axe в обеих темах на 1440 и 390", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = await seedRecord(page);
  await login(page, "viewer", "viewer");
  await openDictionary(page, name);
  await expectRowContract(page);
  for (const theme of ["ops", "dark"] as const) {
    await chooseTheme(page, theme);
    for (const size of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(size);
      await openRowByCell(page);
      await expectViewerPanel(page);
      await expectNoCriticalAxe(page);
      await page.getByTestId("record-panel-close").click();
      await expect(page.getByTestId("record-panel")).toHaveCount(0);
    }
  }
});
