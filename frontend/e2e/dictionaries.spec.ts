import { expect, test } from "@playwright/test";
import { confirmAction, createDictionary, login, uniqueName } from "./helpers";

test.beforeEach(async ({ page }) => {
  await login(page, "admin", "admin");
});

test("создание SCD1 и SCD2 со своими колонками интервала", async ({ page }) => {
  const scd1 = uniqueName("ui_scd1");
  const scd2 = uniqueName("ui_scd2");
  await createDictionary(page, { name: scd1, historized: false });
  await expect(page.getByText("SCD1", { exact: true })).toBeVisible();
  await createDictionary(page, { name: scd2, historized: true, custom: true });
  await expect(page.getByText("SCD2", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "start_at" }),
  ).toBeVisible();
});

test("пустые, повторные и некорректные имена отклоняются", async ({ page }) => {
  await page.getByTestId("create-dictionary").click();
  await page.getByTestId("create-submit").click();
  await expect(page.getByTestId("create-error")).toBeVisible();

  await page.getByTestId("dict-name").fill("countries");
  await page.getByTestId("create-submit").click();
  await expect(page.getByTestId("create-error")).toContainText(
    /существ|уже|Conflict|конфликт/i,
  );

  await page.getByTestId("dict-name").fill("Bad Name");
  await page.getByTestId("create-submit").click();
  await expect(page.getByTestId("create-error")).toContainText("Имя таблицы");
});

test("схема без ключа и с повторным полем отклоняется", async ({ page }) => {
  await page.getByTestId("create-dictionary").click();
  await page.getByTestId("dict-name").fill(uniqueName("ui_bad"));
  await page.getByTestId("schema-pk-0").uncheck();
  await page.getByTestId("create-submit").click();
  await expect(page.getByTestId("create-error")).toContainText(
    "первичного ключа",
  );

  await page.getByTestId("schema-pk-0").check();
  await page.getByTestId("schema-name-1").fill("code");
  await page.getByTestId("create-submit").click();
  await expect(page.getByTestId("create-error")).toContainText("дважды");

  await page.getByTestId("schema-name-1").fill("1bad");
  await page.getByTestId("create-submit").click();
  await expect(page.getByTestId("create-error")).toContainText(
    "Некорректное имя поля",
  );
  await page.getByTestId("create-cancel").click();
  await expect(page.getByTestId("dict-name")).toHaveCount(0);
});

test("удаление таблицы подтверждается и отменяется", async ({ page }) => {
  const name = uniqueName("ui_del");
  await createDictionary(page, { name, historized: false });
  await page.getByTestId("delete-dictionary").click();
  await confirmAction(page, false);
  await expect(page.getByTestId(`dict-link-${name}`)).toBeVisible();
  await page.getByTestId("delete-dictionary").click();
  await confirmAction(page, true);
  await expect(page.getByTestId(`dict-link-${name}`)).toHaveCount(0);
});
