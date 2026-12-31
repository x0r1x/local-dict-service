import { expect, test } from "./fixtures";
import {
  chooseOption,
  confirmAction,
  createDictionary,
  chooseTheme,
  login,
  openCreatePanel,
  uniqueName,
} from "./helpers";

test("снимки, сравнение и откат с подтверждением", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_snap");
  await createDictionary(page, { name, historized: false });
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("S-1");
  await page.getByTestId("field-name").fill("Снимок");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("page-status")).toContainText("1 записей");
  await page.getByTestId("tab-history").click();
  await expect(page.getByTestId("history-table")).toBeVisible();
  await expect(page.getByTestId("snapshot-open").nth(1)).toBeVisible();
  await page.getByTestId("diff-left").click();
  const values = await page
    .locator('[role="option"]')
    .evaluateAll((items) =>
      items
        .map((item) => item.getAttribute("data-value") || "")
        .filter(Boolean),
    );
  await page.keyboard.press("Escape");
  expect(values.length).toBeGreaterThan(1);
  await chooseOption(page, "diff-left", values[1]);
  await chooseOption(page, "diff-right", values[0]);
  await page.getByTestId("diff-run").click();
  await expect(page.getByTestId("diff-result")).toContainText("Добавлено:");

  await page.getByTestId("snapshot-rollback").first().click();
  await expect(page.getByRole("alertdialog")).toContainText(
    /Откатить к состоянию на \d{2}\.\d{2}\.\d{4} \d{2}:\d{2} \(Europe\/Moscow\)\?/,
  );
  await expect(page.getByTestId("confirm-accept")).toHaveText("Откатить");
  await confirmAction(page, false);
  await expect(page.getByTestId("snapshot-rollback").first()).toBeVisible();
  await page.getByTestId("snapshot-rollback").first().click();
  await confirmAction(page, true);
  await page.getByTestId("tab-records").click();
  await expect(page.getByTestId("page-status")).toContainText("0 записей");
});

test("тема сохраняется после перезагрузки, Swagger открывается", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await chooseTheme(page, "dark");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await chooseTheme(page, "ops");
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  const popupPromise = page.waitForEvent("popup");
  await page.getByTestId("swagger-link").click();
  const popup = await popupPromise;
  await expect(popup.getByText("Local Dictionary Service API")).toBeVisible();
});

test("Swagger на узком экране и схема OpenAPI", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  await expect(page.getByTestId("swagger-link")).toBeVisible();
  const popupPromise = page.waitForEvent("popup");
  await page.getByTestId("swagger-link").click();
  const popup = await popupPromise;
  await expect(popup.getByText("Local Dictionary Service API")).toBeVisible();
  const schema = await popup.request.get("/api/v1/openapi.json");
  expect(schema.ok()).toBeTruthy();
  const body = (await schema.json()) as { info?: { title?: string } };
  expect(body.info?.title).toBe("Local Dictionary Service API");
});

test("обрыв документации API не открывает Swagger", async ({ page }) => {
  await login(page, "admin", "admin");
  await page.route("**/api/v1/docs**", (route) => route.abort());
  const popupPromise = page.waitForEvent("popup");
  await page.getByTestId("swagger-link").click();
  const popup = await popupPromise;
  await expect(popup.getByText("Local Dictionary Service API")).toHaveCount(0);
  await expect(page.getByTestId("app-shell")).toBeVisible();
  await expect(page.getByTestId("swagger-link")).toBeVisible();
});

test("недоступный backend показывает понятную ошибку", async ({ page }) => {
  await login(page, "admin", "admin");
  await page.route("**/api/v1/dictionaries", (route) => route.abort());
  await page.route("**/api/v1/config", (route) => route.abort());
  await page.reload();
  await expect(
    page.getByTestId("workspace-error").or(page.getByTestId("auth-error")),
  ).toBeVisible();
});
