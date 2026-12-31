import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";
import {
  chooseTheme,
  login,
  openDictionary,
  visibleTestId,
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

test("каркас показывает стенд, крошки и строку состояния", async ({ page }) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await expect(visibleTestId(page, "environment-badge")).toHaveText("Стенд");
  await expect(page.getByTestId("breadcrumbs")).toContainText("Справочники");
  await expect(page.getByTestId("breadcrumbs")).toContainText("Страны");
  await expect(page.getByTestId("app-footer")).toContainText("Стенд");
  await expect(page.getByTestId("footer-version")).toContainText(
    "Версия 1.0.0",
  );
  await expect(page.getByTestId("footer-timezone")).toHaveText("Europe/Moscow");
  await expect(page.getByTestId("footer-refreshed")).toHaveText(
    /Каталог обновлён \d{2}\.\d{2}\.\d{4} \d{2}:\d{2}/,
  );
  await page.getByTestId("help-link").click();
  await expect(page.getByTestId("help-dialog")).toContainText(
    "Выберите справочник",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("help-dialog")).toHaveCount(0);
});

test("крошки меняются при создании и возвращаются к справочнику", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openDictionary(page, "currencies");
  await page.getByTestId("create-dictionary").click();
  await expect(page.getByTestId("breadcrumbs")).toContainText(
    "Новый справочник",
  );
  await page.getByTestId("breadcrumbs").getByRole("button").click();
  await expect(page.getByTestId("records-table")).toBeVisible();
  await expect(page.getByTestId("breadcrumbs")).toContainText("Валюты");
  await expect(page.getByTestId("breadcrumbs")).not.toContainText(
    "Новый справочник",
  );
});

test("метка промышленного контура отличается от стенда", async ({ page }) => {
  await page.route("**/api/v1/config", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: { ...body, environment: "production" },
    });
  });
  await login(page, "admin", "admin");
  const badge = visibleTestId(page, "environment-badge");
  await expect(badge).toHaveText("Пром");
  await expect(badge).toHaveAttribute("data-environment", "prod");
  const prodColor = await badge.evaluate(
    (node) => getComputedStyle(node).backgroundColor,
  );
  await page.unroute("**/api/v1/config");
  await page.reload();
  await expect(visibleTestId(page, "environment-badge")).toHaveText("Стенд");
  const standColor = await visibleTestId(page, "environment-badge").evaluate(
    (node) => getComputedStyle(node).backgroundColor,
  );
  expect(prodColor).not.toBe(standColor);
});

test("ссылка к содержанию переводит фокус, меню пользователя закрывается", async ({
  page,
}) => {
  await login(page, "viewer", "viewer");
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("skip-to-content")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).toBeFocused();
  await page.getByTestId("user-menu").click();
  await expect(page.getByTestId("logout")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("logout")).toHaveCount(0);
});

test("каркас проходит axe в обеих темах и на узком экране", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await expectNoCriticalAxe(page);
  await chooseTheme(page, "dark");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect
    .poll(async () =>
      page
        .getByTestId("create-dictionary")
        .evaluate((node) => getComputedStyle(node).backgroundColor),
    )
    .toBe("rgb(30, 159, 233)");
  await expectNoCriticalAxe(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("footer-environment")).toBeVisible();
  await expect(page.getByTestId("app-footer")).toBeVisible();
  await expect(page.getByTestId("records-table")).toBeVisible();
  await expect(page.getByTestId("catalog-menu")).toBeVisible();
});

test("конфиг с ok false не открывает Keycloak и не показывает оболочку", async ({
  page,
}) => {
  const leaked: string[] = [];
  page.on("request", (request) => {
    if (
      request.url().includes("127.0.0.1:1") ||
      request.url().includes("hacked")
    ) {
      leaked.push(request.url());
    }
  });
  await page.route("**/api/v1/config", async (route) => {
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({
        keycloak_url: "http://127.0.0.1:1",
        realm: "hacked",
        client_id: "hacked",
        business_timezone: "UTC",
        environment: "hacked",
        version: "0",
        build: "0",
      }),
    });
  });
  await page.goto("/");
  await expect(page.getByTestId("auth-error")).toBeVisible();
  await expect(page.locator("#username")).toHaveCount(0);
  await expect(page.getByTestId("app-shell")).toHaveCount(0);
  expect(leaked).toEqual([]);
});

test("конфиг без полей каркаса не показывает пустую метку стенда", async ({
  page,
}) => {
  await page.route("**/api/v1/config", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: { ...body, environment: "", version: "", build: "" },
    });
  });
  await login(page, "admin", "admin");
  await expect(visibleTestId(page, "environment-badge")).toHaveText("Стенд");
  await expect(page.getByTestId("footer-version")).toContainText("1.0.0");
});
