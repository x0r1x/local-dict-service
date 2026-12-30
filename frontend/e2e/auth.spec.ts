import { expect, test } from "./fixtures";
import { login, users } from "./helpers";

test("вход администратора, пользователя и наблюдателя", async ({ page }) => {
  for (const account of [users.admin, users.user, users.viewer]) {
    await login(page, account.username, account.password);
    await page.getByTestId("user-menu").click();
    await expect(page.getByTestId("current-user")).toHaveText(account.username);
    await expect(page.getByTestId("current-role")).toHaveText(
      account.role === "admin"
        ? "Администратор"
        : account.role === "user"
          ? "Редактор"
          : "Наблюдатель",
    );
    await page.getByTestId("logout").click();
    await expect(page.locator("#username")).toBeVisible();
  }
});

test("неверный пароль остаётся на форме Keycloak", async ({ page }) => {
  await page.goto("/");
  await page.locator("#username").fill("admin");
  await page.locator("#password").fill("wrong-password");
  await page.locator("#kc-login").click();
  await expect(page.getByText("Invalid username or password.")).toBeVisible();
  await expect(page.getByTestId("app-shell")).toHaveCount(0);
});

test("выход завершает сессию, повторный вход нужен снова", async ({ page }) => {
  await login(page, "admin", "admin");
  await page.getByTestId("user-menu").click();
  await page.getByTestId("logout").click();
  await expect(page.locator("#username")).toBeVisible();
  await page.goto("/");
  await expect(page.locator("#username")).toBeVisible();
});

test("очистка cookie сессии возвращает на вход", async ({ page, context }) => {
  await login(page, "viewer", "viewer");
  await context.clearCookies();
  await page.goto("/");
  await expect(page.locator("#username")).toBeVisible();
});

test("обрыв выхода из Keycloak показывает ошибку и оставляет сессию", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await page.route("**/openid-connect/logout**", (route) => route.abort());
  await page.getByTestId("user-menu").click();
  await page.getByTestId("logout").click();
  await expect(page.getByTestId("app-shell")).toBeVisible();
  await expect(
    page
      .getByTestId("auth-error")
      .or(page.getByTestId("workspace-error"))
      .or(
        page.getByText(/не удалось выйти|выход недоступен|сервис недоступен/i),
      ),
  ).toBeVisible();
  await expect(page.locator("#username")).toHaveCount(0);
});
