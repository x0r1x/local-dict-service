import { expect, test } from "./fixtures";
import {
  chooseOption,
  clickRowAction,
  confirmRecordDelete,
  createDictionary,
  login,
  openCreatePanel,
  openDictionary,
  uniqueName,
} from "./helpers";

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
