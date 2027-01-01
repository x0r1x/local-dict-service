import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";
import {
  clickRowAction,
  closeRecordPanel,
  createDictionary,
  chooseTheme,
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

test("создание и правка открываются в правой панели", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await expect(page.getByTestId("record-form")).toHaveCount(0);
  await expect(page.getByTestId("records-table")).toBeVisible();

  await openCreatePanel(page);
  await expect(page.getByTestId("records-table")).toBeVisible();
  await expect(page.getByTestId("record-panel")).toContainText("Новая запись");
  await expect(page.getByTestId("record-panel")).toContainText(
    "Код ISO 3166-1 alpha-2 *",
  );
  await expect(page.getByTestId("record-panel")).toContainText("Название *");
  await page.getByTestId("record-panel-close").click();
  await expect(page.getByTestId("record-panel")).toHaveCount(0);

  await clickRowAction(page, "record-edit");
  await expect(page.getByTestId("record-panel")).toContainText("Запись");
  await expect(page.getByTestId("field-code")).toBeDisabled();
  await expect(page.getByTestId("field-code-locked")).toHaveText(
    "Первичный ключ после создания не меняется.",
  );
  await expect(page.getByTestId("field-name")).toBeEnabled();
  await closeRecordPanel(page);
});

test("кнопки панели: календарь, ссылка сводки, отмена и закрытие", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_panel");
  await createDictionary(page, { name, historized: true });
  await openCreatePanel(page);
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("record-error-summary")).toBeFocused();
  await page
    .getByTestId("record-error-summary")
    .getByRole("link")
    .first()
    .click();
  await expect(page.getByTestId("field-code")).toBeFocused();

  await page.getByTestId("effective-at-calendar").click();
  await expect(page.getByRole("grid")).toBeVisible();
  await page.getByRole("gridcell").filter({ hasText: /^10$/ }).first().click();
  await expect(page.getByTestId("effective-at")).toHaveValue(
    /10\.\d{2}\.\d{4} 00:00/,
  );
  await expect(page.getByTestId("record-panel")).toBeVisible();

  await page.getByTestId("field-code").fill("P-1");
  await page.getByTestId("field-name").fill("Панель");
  await page.getByTestId("effective-at").fill("10.06.2024 08:00");
  await page.getByTestId("record-cancel").click();
  await expect(page.getByTestId("confirm-accept")).toBeVisible();
  await page.getByTestId("confirm-cancel").click();
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await expect(page.getByTestId("effective-at")).toHaveValue(
    "10.06.2024 08:00",
  );
  await expect(page.getByTestId("field-name")).toHaveValue("Панель");
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const panel = document.querySelector('[data-testid="record-panel"]');
        return Boolean(panel && panel.contains(document.activeElement));
      }),
    )
    .toBeTruthy();
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("Панель");

  await openCreatePanel(page);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
});

test("устаревший If-Match и отсутствие заголовка остаются в панели", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_pre");
  await createDictionary(page, { name, historized: false });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("M-1");
  await page.getByTestId("field-name").fill("Без метки");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("M-1");
  await clickRowAction(page, "record-edit");
  await page.route(`**/api/v1/dictionaries/${name}/records`, async (route) => {
    if (route.request().method() !== "PUT") {
      await route.continue();
      return;
    }
    const headers = { ...route.request().headers() };
    delete headers["if-match"];
    await route.continue({ headers });
  });
  await page.getByTestId("field-name").fill("Правка без метки");
  await page.getByTestId("record-save").click();
  await expect(page.getByTestId("record-error-summary")).toContainText(
    "Требуется заголовок If-Match с ETag текущего снимка",
  );
  await page.unroute(`**/api/v1/dictionaries/${name}/records`);
  await closeRecordPanel(page);
});

test("наблюдатель открывает просмотр записи без сохранения", async ({
  page,
}) => {
  await login(page, "viewer", "viewer");
  await openDictionary(page, "countries");
  await expect(page.getByTestId("add-record")).toBeDisabled();
  await expect(page.getByTestId("viewer-readonly")).toBeVisible();
  await page.getByTestId("record-actions").first().click();
  await expect(page.getByTestId("record-edit")).toBeDisabled();
  await page.keyboard.press("Escape");
  const row = page.getByTestId("record-row").first();
  await expect(row).not.toHaveAttribute("aria-label");
  await expect(row).toHaveAttribute("aria-describedby", "record-row-hint");
  await row.getByRole("cell").nth(1).click();
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await expect(page.getByTestId("record-panel")).toContainText(
    "Просмотр записи. Изменение недоступно.",
  );
  await expect(page.getByTestId("field-name")).toBeDisabled();
  await expect(page.getByTestId("record-save")).toHaveCount(0);
  await page.getByTestId("record-panel-close").click();
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await expect(row).toBeFocused();
});

test("панель записи проходит axe в обеих темах и на узком экране", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await clickRowAction(page, "record-edit");
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await expectNoCriticalAxe(page);
  await closeRecordPanel(page);
  await chooseTheme(page, "dark");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await clickRowAction(page, "record-edit");
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await page.waitForTimeout(300);
  await expectNoCriticalAxe(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await expect(page.getByTestId("record-save")).toBeVisible();
  const box = await page.getByTestId("record-panel").boundingBox();
  expect(box).not.toBeNull();
  expect(box?.width ?? 0).toBeGreaterThan(300);
});

test("посимвольный ввод не уводит фокус с текущего поля", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await openCreatePanel(page);
  await page.getByTestId("field-name").click();
  await page.getByTestId("field-name").pressSequentially("Армения");
  await expect(page.getByTestId("field-name")).toBeFocused();
  await expect(page.getByTestId("field-name")).toHaveValue("Армения");
  await closeRecordPanel(page);

  await openDictionary(page, "products");
  await openCreatePanel(page);
  await page.getByTestId("effective-at").click();
  await page.getByTestId("effective-at").pressSequentially("10.06.2024 08:00");
  await expect(page.getByTestId("effective-at")).toBeFocused();
  await expect(page.getByTestId("effective-at")).toHaveValue(
    "10.06.2024 08:00",
  );
  await closeRecordPanel(page);
});

test("неверная дата блокирует сохранение и закрытие спрашивает подтверждение", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_date");
  await createDictionary(page, { name, historized: false, fields: "typed" });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("D-1");
  await page.getByTestId("field-name").fill("Дата");
  await page.getByTestId("field-released").pressSequentially("not-a-date");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await expect(page.getByTestId("records-table")).not.toContainText("D-1");
  await expect(page.getByTestId("field-released-error")).toContainText(
    "ДД.ММ.ГГГГ",
  );
  await page.getByTestId("record-cancel").click();
  await expect(page.getByTestId("confirm-accept")).toBeVisible();
  await page.getByTestId("confirm-cancel").click();
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await closeRecordPanel(page);
});

test("во время сохранения панель не закрывается", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_save");
  await createDictionary(page, { name, historized: false });
  await openCreatePanel(page);
  await page.route(`**/api/v1/dictionaries/${name}/records`, async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await page.getByTestId("field-code").fill("S-1");
  await page.getByTestId("field-name").fill("Ждём");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("record-insert")).toBeDisabled();
  await page.getByTestId("record-cancel").click({ force: true });
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await expect(page.getByTestId("records-table")).toContainText("S-1");
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await page.unroute(`**/api/v1/dictionaries/${name}/records`);
});

test("сохранение клавишей Enter возвращает фокус на кнопку открытия", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_enter");
  await createDictionary(page, { name, historized: false });
  await page.getByTestId("add-record").click();
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await page.getByTestId("field-code").fill("E-1");
  await page.getByTestId("field-name").fill("Enter");
  await page.getByTestId("field-name").press("Enter");
  await expect(page.getByTestId("records-table")).toContainText("E-1");
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await expect(page.getByTestId("add-record")).toBeFocused();

  await page.getByTestId("record-actions").first().click();
  await page.getByTestId("record-edit").click();
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await page.getByTestId("field-name").fill("Enter 2");
  await page.getByTestId("field-name").press("Enter");
  await expect(page.getByTestId("records-table")).toContainText("Enter 2");
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await expect(page.getByTestId("record-actions").first()).toBeFocused();
});

test("после закрытия фокус возвращается на кнопку открытия", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await page.getByTestId("add-record").click();
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await page.getByTestId("record-cancel").click();
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await expect(page.getByTestId("add-record")).toBeFocused();

  await page.getByTestId("record-actions").first().click();
  await page.getByTestId("record-edit").click();
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await page.getByTestId("record-cancel").click();
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
  await expect(page.getByTestId("record-actions").first()).toBeFocused();
});

test("клавиатура удерживает фокус в панели и закрывает чистую форму", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await openCreatePanel(page);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  const inside = await page.evaluate(() => {
    const panel = document.querySelector('[data-testid="record-panel"]');
    return Boolean(panel && panel.contains(document.activeElement));
  });
  expect(inside).toBeTruthy();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
});

test("календарь поля даты в панели имеет testid и выбирает день", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_datecal");
  await createDictionary(page, { name, historized: false, fields: "typed" });
  await openCreatePanel(page);
  await expect(page.getByTestId("field-released-calendar")).toBeVisible();
  await page.getByTestId("field-released-calendar").click();
  await expect(page.getByRole("grid")).toBeVisible();
  await page.getByRole("gridcell").filter({ hasText: /^10$/ }).first().click();
  await expect(page.getByTestId("field-released")).toHaveValue(
    /10\.\d{2}\.\d{4}/,
  );
  await expect(page.getByRole("grid")).toHaveCount(0);
  await expect(page.getByTestId("record-panel")).toBeVisible();
});

test("календарь даты действия сохраняет время и выбирает високосный день", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_leap");
  await createDictionary(page, { name, historized: true });
  await openCreatePanel(page);
  await page.getByTestId("effective-at").fill("10.02.2024 08:00");
  await page.getByTestId("effective-at-calendar").click();
  await expect(page.getByRole("grid")).toBeVisible();
  await page.getByRole("gridcell").filter({ hasText: /^29$/ }).click();
  await expect(page.getByTestId("effective-at")).toHaveValue(
    "29.02.2024 08:00",
  );
  await page.getByTestId("effective-at-calendar").click();
  await page.getByRole("button", { name: /next month|следующ/i }).click();
  await page.getByRole("gridcell").filter({ hasText: /^1$/ }).first().click();
  await expect(page.getByTestId("effective-at")).toHaveValue(
    "01.03.2024 08:00",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("effective-at-calendar")).toBeVisible();
});
