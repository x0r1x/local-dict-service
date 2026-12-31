import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";
import {
  chooseOption,
  createDictionary,
  chooseTheme,
  login,
  openCreatePanel,
  openDictionary,
  uniqueName,
  waitForSettledUi,
} from "./helpers";

const LONG_VALUE =
  "Длинное значение колонки для проверки обрезки и закреплённых действий";

async function cellDisplayTitle(cell: import("@playwright/test").Locator) {
  return cell.evaluate((node) => {
    const own = node.getAttribute("title");
    if (own) return own;
    const inner = node.querySelector("[title]");
    return inner?.getAttribute("title") ?? "";
  });
}

async function cellIsTruncated(cell: import("@playwright/test").Locator) {
  return cell.evaluate((node) => {
    const target =
      (node.querySelector(".truncate") as HTMLElement | null) ||
      (node.firstElementChild as HTMLElement | null) ||
      node;
    return target.scrollWidth > target.clientWidth + 1;
  });
}

async function expectNeighborClearOfActions(
  page: import("@playwright/test").Page,
) {
  const overlap = await page.evaluate(() => {
    const table = document.querySelector('[data-testid="records-table"]');
    const row = table?.querySelector("tbody tr");
    const cells = row ? [...row.querySelectorAll("td")] : [];
    const data = cells[cells.length - 2];
    const actions = document.querySelector<HTMLElement>(
      '[data-testid="record-actions"]',
    );
    const scroller = table?.closest(
      '[data-slot="table-container"]',
    ) as HTMLElement | null;
    if (!data || !actions || !scroller) {
      return { ok: false, reason: "missing" };
    }
    scroller.scrollLeft = scroller.scrollWidth;
    const dataBox = data.getBoundingClientRect();
    const actionBox = actions.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    const visibleLeft = Math.max(dataBox.left, view.left);
    const visibleRight = Math.min(dataBox.right, view.right);
    const x = (visibleLeft + visibleRight) / 2;
    const y = dataBox.top + dataBox.height / 2;
    const hit = document.elementFromPoint(x, y);
    const hitsActions = Boolean(
      hit && (actions === hit || actions.contains(hit)),
    );
    return {
      ok: !hitsActions && dataBox.right <= actionBox.left + 1,
      hitsActions,
      dataRight: dataBox.right,
      actionLeft: actionBox.left,
      x,
      y,
    };
  });
  expect(overlap, JSON.stringify(overlap)).toMatchObject({ ok: true });
}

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

async function clearTablePrefs(page: import("@playwright/test").Page) {
  await page.evaluate(() => {
    localStorage.removeItem("dict-density");
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("dict-columns:")) localStorage.removeItem(key);
    }
  });
}

test("панель таблицы показывает подписи, плотность и столбцы", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await expect(page.getByTestId("records-toolbar")).toBeVisible();
  await expect(page.getByTestId("sort-code")).toContainText(
    "Код ISO 3166-1 alpha-2",
  );
  await expect(page.getByTestId("sort-code")).toContainText("code");
  const comfortableHeight = await page
    .getByTestId("records-table")
    .locator("tbody tr")
    .first()
    .evaluate((node) => node.getBoundingClientRect().height);
  await page.getByTestId("density-compact").click();
  await expect(page.getByTestId("records-table")).toHaveAttribute(
    "data-density",
    "compact",
  );
  await expect
    .poll(async () =>
      page
        .getByTestId("records-table")
        .locator("tbody tr")
        .first()
        .evaluate((node) => node.getBoundingClientRect().height),
    )
    .toBeLessThan(comfortableHeight);
  await page.getByTestId("columns-menu").click();
  await page.getByTestId("column-toggle-name").click();
  await expect(page.getByTestId("sort-name")).toHaveCount(0);
  await expect(page.getByTestId("sort-code")).toBeVisible();
  await expect(page.getByTestId("column-toggle-code")).toBeDisabled();
  await expect(page.getByTestId("column-toggle-code")).toBeChecked();
});

test("пустой поиск объясняет отсутствие записей и сбрасывается", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await page.getByTestId("record-search").fill("нет-такой-записи");
  await page.getByTestId("apply-filters").click();
  await expect(page.getByTestId("records-no-match")).toContainText(
    "Записи не найдены",
  );
  await page.getByTestId("reset-search").click();
  await expect(page.getByTestId("records-no-match")).toHaveCount(0);
  await expect(page.getByTestId("records-table")).toContainText("Россия");
});

test("панель таблицы проходит axe в обеих темах и на узком экране", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await expectNoCriticalAxe(page);
  await chooseTheme(page, "dark");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.waitForTimeout(300);
  await expectNoCriticalAxe(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("records-toolbar")).toBeVisible();
  await expect(page.getByTestId("records-table")).toBeVisible();
});

test("каждая кнопка панели, клавиатура и возврат столбца", async ({ page }) => {
  await login(page, "admin", "admin");
  await clearTablePrefs(page);
  await page.reload();
  await expect(page.getByTestId("app-shell")).toBeVisible();
  await openDictionary(page, "countries");
  const comfortableHeight = await page
    .getByTestId("records-table")
    .locator("tbody tr")
    .first()
    .evaluate((node) => node.getBoundingClientRect().height);
  await page.getByTestId("density-compact").click();
  await page.getByTestId("density-comfortable").click();
  await expect
    .poll(async () =>
      page
        .getByTestId("records-table")
        .locator("tbody tr")
        .first()
        .evaluate((node) => node.getBoundingClientRect().height),
    )
    .toBeGreaterThanOrEqual(comfortableHeight - 1);

  await page.getByTestId("record-search").fill("Рос");
  await page.getByTestId("apply-filters").click();
  await expect(page.getByTestId("records-table")).toContainText("Россия");
  await page.getByTestId("record-search").fill("");
  await chooseOption(page, "filter-field", "code");
  await page.getByTestId("filter-value").fill("KZ");
  await page.getByTestId("apply-filters").click();
  await expect(page.getByTestId("records-table")).toContainText("Казахстан");

  await page.getByTestId("filter-value").fill("");
  await page.getByTestId("apply-filters").click();
  await page.getByTestId("sort-name").focus();
  await page.keyboard.press("Enter");
  await expect(
    page.locator("th", { has: page.getByTestId("sort-name") }),
  ).toHaveAttribute("aria-sort", "ascending");

  await page.getByTestId("columns-menu").click();
  await page.getByTestId("column-toggle-name").click();
  await expect(page.getByTestId("sort-name")).toHaveCount(0);
  await page.getByTestId("column-toggle-name").click();
  await expect(page.getByTestId("sort-name")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("column-toggle-name")).toHaveCount(0);
  await expect(page.getByTestId("columns-menu")).toBeFocused();

  await expect(page.getByTestId("page-prev")).toBeDisabled();
  await expect(page.getByTestId("page-next")).toBeDisabled();

  await expect(page.getByTestId("density-comfortable")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByTestId("density-compact")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await page.getByTestId("density-compact").click();
  await expect(page.getByTestId("density-compact")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("плотность и столбцы переживают перезагрузку и смену справочника", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await clearTablePrefs(page);
  await openDictionary(page, "countries");
  await page.getByTestId("density-compact").click();
  await page.getByTestId("columns-menu").click();
  await page.getByTestId("column-toggle-name").click();
  await page.reload();
  await expect(page.getByTestId("app-shell")).toBeVisible();
  await openDictionary(page, "countries");
  await expect(page.getByTestId("records-table")).toHaveAttribute(
    "data-density",
    "compact",
  );
  await expect(page.getByTestId("sort-name")).toHaveCount(0);
  await expect(page.getByTestId("sort-code")).toBeVisible();
  await openDictionary(page, "currencies");
  await expect(page.getByTestId("sort-name")).toBeVisible();
});

test("сброс поиска на срезе SCD2 сохраняет дату", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "products");
  await expect(page.getByTestId("sort-sku")).toContainText("Артикул");
  await page.getByTestId("as-of-date").fill("10.06.2024");
  await expect(page.getByTestId("records-table")).toContainText("Ставка 4");
  await page.getByTestId("record-search").fill("нет-такой-записи");
  await page.getByTestId("apply-filters").click();
  await expect(page.getByTestId("records-no-match")).toContainText(
    "Записи не найдены",
  );
  const resetLoad = page.waitForRequest(
    (request) =>
      request.url().includes("/api/v1/dictionaries/products/records") &&
      !request.url().includes("search="),
  );
  await page.getByTestId("reset-search").click();
  expect((await resetLoad).url()).toContain("as_of_date=");
  await expect(page.getByTestId("as-of-date")).toHaveValue("10.06.2024");
  await expect(page.getByTestId("records-table")).toContainText("Ставка 4");
  await expect(page.getByTestId("records-no-match")).toHaveCount(0);
  await page.getByTestId("columns-menu").click();
  await page.getByTestId("column-toggle-valid_from_dttm").click();
  await expect(page.getByTestId("sort-valid_from_dttm")).toHaveCount(0);
  await expect(page.getByTestId("sort-sku")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Открыть календарь" }).click();
  await page.keyboard.press("Escape");
  await chooseOption(page, "as-of-mode", "datetime");
  await expect(page.getByTestId("as-of-dttm")).toBeVisible();
});

test("редактор пользуется панелью", async ({ page }) => {
  await login(page, "editor", "editor");
  await openDictionary(page, "countries");
  await expect(page.getByTestId("records-toolbar")).toBeVisible();
  await page.getByTestId("sort-code").click();
  await page.getByTestId("density-compact").click();
  await page.getByTestId("columns-menu").click();
  await expect(page.getByTestId("column-toggle-code")).toBeDisabled();
  await expect(page.getByTestId("column-toggle-code")).toBeChecked();
  await expect(page.getByTestId("add-record")).toBeEnabled();
});

test("наблюдатель пользуется панелью без права записи", async ({ page }) => {
  await login(page, "viewer", "viewer");
  await openDictionary(page, "countries");
  await expect(page.getByTestId("records-toolbar")).toBeVisible();
  await page.getByTestId("sort-code").click();
  await page.getByTestId("density-compact").click();
  await page.getByTestId("columns-menu").click();
  await expect(page.getByTestId("column-toggle-code")).toBeDisabled();
  await expect(page.getByTestId("column-toggle-code")).toBeChecked();
  await expect(page.getByTestId("add-record")).toBeDisabled();
});

test("пустой фильтр, битые настройки и обрыв списка", async ({ page }) => {
  await login(page, "admin", "admin");
  await page.evaluate(() => {
    localStorage.setItem("dict-density", "unknown");
    localStorage.setItem("dict-columns:countries", "{");
  });
  await page.reload();
  await expect(page.getByTestId("app-shell")).toBeVisible();
  await openDictionary(page, "countries");
  await expect(page.getByTestId("records-table")).toHaveAttribute(
    "data-density",
    "comfortable",
  );
  await expect(page.getByTestId("sort-code")).toBeVisible();
  await expect(page.getByTestId("sort-name")).toBeVisible();
  await expect(page.getByTestId("sort-iso3")).toBeVisible();

  await chooseOption(page, "filter-field", "code");
  await page.getByTestId("filter-value").fill("ZZZ");
  await page.getByTestId("apply-filters").click();
  await expect(page.getByTestId("records-no-match")).toContainText(
    "Записи не найдены",
  );

  await page.route("**/api/v1/dictionaries/countries/records?**", (route) =>
    route.abort(),
  );
  await page.getByTestId("apply-filters").click();
  await expect(page.getByTestId("records-error")).toContainText(
    "Сервис недоступен",
  );
  await page.unroute("**/api/v1/dictionaries/countries/records?**");
  await page.getByTestId("reset-search").click();
  await expect(page.getByTestId("records-table")).toContainText("Россия");
  await expect(page.getByTestId("records-error")).toHaveCount(0);
});

test("поле без описания и скрытие столбца текущей сортировки", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_nodesc");
  await createDictionary(page, {
    name,
    historized: false,
    fields: "typed",
  });
  await expect(page.getByTestId("sort-code")).toHaveText("code ↑");
  await expect(page.getByTestId("sort-code").locator("span")).toHaveCount(1);
  const qtyBox = await page
    .getByTestId("sort-qty")
    .evaluate((node) => node.getBoundingClientRect());
  expect(qtyBox.width).toBeGreaterThanOrEqual(24);
  expect(qtyBox.height).toBeGreaterThanOrEqual(24);

  await openDictionary(page, "countries");
  await page.getByTestId("sort-name").click();
  await expect(
    page.locator("th", { has: page.getByTestId("sort-name") }),
  ).toHaveAttribute("aria-sort", "ascending");
  await page.getByTestId("columns-menu").click();
  await page.getByTestId("column-toggle-name").click();
  await expect(page.getByTestId("sort-name")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByTestId("sort-code").click();
  await expect(
    page.locator("th", { has: page.getByTestId("sort-code") }),
  ).toHaveAttribute("aria-sort", "ascending");
});

test("длинное значение обрезается, title полный, колонка не под Действия", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_longcell");
  await createDictionary(page, { name, historized: false });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("L-1");
  await page.getByTestId("field-name").fill(LONG_VALUE);
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("L-1");
  const nameCell = page
    .getByTestId("records-table")
    .locator("tbody tr")
    .first()
    .locator("td")
    .nth(2);
  expect(await cellDisplayTitle(nameCell)).toBe(LONG_VALUE);
  expect(await cellIsTruncated(nameCell)).toBe(true);
  await expectNeighborClearOfActions(page);
});

test("короткое значение, пустая ячейка и Действия на 390", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  const shortCell = page
    .getByTestId("records-table")
    .locator("tbody tr")
    .filter({ hasText: "Россия" })
    .locator("td")
    .nth(2);
  expect(await cellIsTruncated(shortCell)).toBe(false);
  expect(await cellDisplayTitle(shortCell)).toBe("Россия");

  const dict = uniqueName("ui_emptycell");
  await createDictionary(page, {
    name: dict,
    historized: false,
    fields: "typed",
  });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("E-1");
  await page.getByTestId("field-name").fill("Пусто");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("E-1");
  const emptyCell = page
    .getByTestId("records-table")
    .locator("tbody tr")
    .first()
    .locator("td")
    .nth(3);
  await expect(emptyCell).toHaveText("");
  expect(await cellDisplayTitle(emptyCell)).toBe("");

  await page.setViewportSize({ width: 390, height: 844 });
  await openDictionary(page, "countries");
  const actions = page.getByTestId("record-actions").first();
  await expect(actions).toBeVisible();
  const box = await actions.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await actions.click();
  await expect(page.getByTestId("record-edit")).toBeVisible();
  await page.keyboard.press("Escape");
});

test("обрезка без title и перекрытие соседней колонки не проходят", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_truncneg");
  await createDictionary(page, { name, historized: false });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("N-1");
  await page.getByTestId("field-name").fill(LONG_VALUE);
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("N-1");
  const nameCell = page
    .getByTestId("records-table")
    .locator("tbody tr")
    .first()
    .locator("td")
    .nth(2);
  expect(await cellDisplayTitle(nameCell)).not.toBe("");
  expect(await cellDisplayTitle(nameCell)).toBe(LONG_VALUE);
  await expectNeighborClearOfActions(page);

  for (const theme of ["ops", "dark"] as const) {
    await chooseTheme(page, theme);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expectNoCriticalAxe(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId("record-actions").first()).toBeVisible();
    await expectNoCriticalAxe(page);
  }
});

test("axe панели в обеих темах на широком и узком экране", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await page.getByTestId("columns-menu").click();
  await expectNoCriticalAxe(page);
  await page.keyboard.press("Escape");
  for (const theme of ["ops", "dark"] as const) {
    await chooseTheme(page, theme);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expectNoCriticalAxe(page);
    await page.setViewportSize({ width: 390, height: 844 });
    for (const id of [
      "record-search",
      "apply-filters",
      "density-comfortable",
      "density-compact",
      "columns-menu",
      "records-table",
    ]) {
      await expect(page.getByTestId(id)).toBeVisible();
    }
    await expectNoCriticalAxe(page);
  }
});
