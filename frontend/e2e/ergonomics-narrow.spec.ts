import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./fixtures";
import {
  chooseTheme,
  login,
  openCatalog,
  openDictionary,
  openUserMenu,
  visibleTestId,
  waitForSettledUi,
} from "./helpers";

const NARROW = [
  { width: 390, height: 844 },
  { width: 360, height: 800 },
  { width: 320, height: 720 },
] as const;

const LONG_USERNAME = "оченьдлинноеимяпользователястенда";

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

async function expectPageFits(page: Page) {
  const overflow = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
  }));
  expect(overflow.sw).toBeLessThanOrEqual(overflow.cw);
}

async function expectHeaderFits(page: Page) {
  const overflow = await page.getByRole("banner").evaluate((node) => ({
    sw: node.scrollWidth,
    cw: node.clientWidth,
    overflowX: getComputedStyle(node).overflowX,
  }));
  expect(overflow.overflowX).not.toBe("auto");
  expect(overflow.overflowX).not.toBe("scroll");
  expect(overflow.sw).toBeLessThanOrEqual(overflow.cw);
}

async function expectAvatarUsable(page: Page, width: number, username: string) {
  const avatar = page.getByTestId("user-menu");
  await expect(avatar).toBeVisible();
  await expect(avatar).toHaveAccessibleName(username);
  await expect(avatar).toHaveClass(/shrink-0/);
  const box = await avatar.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(width);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  const letter = username.slice(0, 1).toUpperCase();
  await expect(avatar).toHaveText(letter);
}

async function expectNameFieldReadable(page: Page, testId: string) {
  const field = page.getByTestId(testId);
  await expect(field).toBeVisible();
  const box = await field.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(192);
  const shown = await field.evaluate((node) => {
    const input = node as HTMLInputElement;
    return {
      value: input.value,
      clipped: input.scrollWidth > input.clientWidth + 1,
    };
  });
  expect(shown.value.length).toBeGreaterThan(0);
  expect(shown.clipped).toBeFalsy();
}

async function mockLongUsername(page: Page) {
  await page.route("**/api/v1/me", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as Record<string, unknown>;
    await route.fulfill({
      response,
      json: { ...body, username: LONG_USERNAME },
    });
  });
}

for (const size of NARROW) {
  test(`узкая шапка ${size.width} показывает название, меню и аватар и даёт выйти`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await login(page, "admin", "admin");
    await expect(
      page
        .getByRole("banner")
        .locator("span.truncate")
        .filter({ hasText: "Справочники" }),
    ).toBeVisible();
    await expect(page.getByTestId("catalog-menu")).toBeVisible();
    await expectAvatarUsable(page, size.width, "admin");
    await expect(visibleTestId(page, "theme-ops")).toHaveCount(0);
    await expect(visibleTestId(page, "theme-dark")).toHaveCount(0);
    await expect(visibleTestId(page, "environment-badge")).toHaveCount(0);
    await expectPageFits(page);
    await expectHeaderFits(page);
    await page.getByTestId("user-menu").click();
    await expect(page.getByTestId("logout")).toBeVisible();
    await expect(page.getByTestId("current-user")).toBeVisible();
    await expect(page.getByTestId("current-role")).toBeVisible();
    await expect(visibleTestId(page, "environment-badge")).toBeVisible();
    await expect(visibleTestId(page, "theme-ops")).toBeVisible();
    await expect(visibleTestId(page, "theme-dark")).toBeVisible();
    await expect(
      page.getByRole("banner").getByTestId("swagger-link"),
    ).toHaveCount(0);
    await expect(page.getByTestId("logout")).toBeVisible();
    await page.getByTestId("logout").click();
    await expect(page.locator("#username")).toBeVisible();
  });
}

test("имя поля схемы на узком экране не уже 192 px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  await openDictionary(page, "countries");
  await page.getByTestId("tab-schema").click();
  await expect(page.getByTestId("schema-name-0")).toHaveValue("code");
  await expectNameFieldReadable(page, "schema-name-0");
  await openCatalog(page);
  await page.getByTestId("create-dictionary").click();
  await expect(page.getByTestId("schema-name-0")).toHaveValue("code");
  await expectNameFieldReadable(page, "schema-name-0");
});

test("на 320 длинное имя, темы из меню и фокус после смены ширины", async ({
  page,
}) => {
  await mockLongUsername(page);
  await page.setViewportSize({ width: 320, height: 720 });
  await login(page, "viewer", "viewer");
  await expectAvatarUsable(page, 320, LONG_USERNAME);
  await openUserMenu(page);
  await expect(page.getByTestId("current-user")).toHaveText(LONG_USERNAME);
  await expect(page.getByTestId("current-role")).toHaveText("Наблюдатель");
  await expect(visibleTestId(page, "environment-badge")).toBeVisible();
  await visibleTestId(page, "theme-dark").click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await chooseTheme(page, "ops");
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await chooseTheme(page, "dark");
  await expect(page.locator("html")).toHaveClass(/dark/);

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(visibleTestId(page, "theme-ops")).toBeVisible();
  await expect(visibleTestId(page, "theme-dark")).toBeVisible();
  await expect(page.getByTestId("user-menu")).toContainText(LONG_USERNAME);
  await expect(visibleTestId(page, "environment-badge")).toBeVisible();
  await expect(visibleTestId(page, "theme-ops")).toContainText("Операционный");
  await expect(visibleTestId(page, "theme-dark")).toContainText("Тёмный");

  await page.setViewportSize({ width: 1440, height: 900 });
  await visibleTestId(page, "theme-dark").focus();
  await expect(visibleTestId(page, "theme-dark")).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("user-menu")).toBeFocused();
});

test("одно поле создания и схема viewer сохраняют ширину имени", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  await openCatalog(page);
  await page.getByTestId("create-dictionary").click();
  await page.getByTestId("schema-delete-1").click();
  await expect(page.getByTestId("schema-name-1")).toHaveCount(0);
  await expectNameFieldReadable(page, "schema-name-0");
  await page.getByTestId("create-cancel").click();

  await page.getByTestId("user-menu").click();
  await page.getByTestId("logout").click();
  await expect(page.locator("#username")).toBeVisible();

  await login(page, "viewer", "viewer");
  await openDictionary(page, "countries");
  await page.getByTestId("tab-schema").click();
  await expect(page.getByTestId("schema-name-0")).toBeVisible();
  await expect(page.getByTestId("schema-name-0")).toBeDisabled();
  await expectNameFieldReadable(page, "schema-name-0");
});

test("узкая шапка не прячет обрезку прокруткой и не оставляет темы в полосе", async ({
  page,
}) => {
  for (const size of NARROW) {
    await page.setViewportSize(size);
    if ((await page.getByTestId("app-shell").count()) === 0) {
      await login(page, "admin", "admin");
    }
    await expect(page.getByTestId("app-shell")).toBeVisible();
    await expectPageFits(page);
    await expectHeaderFits(page);
    await expect(
      page.getByRole("banner").locator('[data-testid="theme-ops"]:visible'),
    ).toHaveCount(0);
    await expect(
      page.getByRole("banner").locator('[data-testid="theme-dark"]:visible'),
    ).toHaveCount(0);
    await expectAvatarUsable(page, size.width, "admin");
    const bodyOverflow = await page.evaluate(
      () => getComputedStyle(document.body).overflowX,
    );
    expect(["auto", "scroll", "hidden"]).not.toContain(bodyOverflow);
    await expect(page.getByTestId("user-menu")).toBeVisible();
    await page.getByTestId("user-menu").click();
    await expect(page.getByTestId("logout")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("logout")).toHaveCount(0);
  }
});

test("узкая шапка и открытое меню проходят axe в обеих темах", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  await expectNoCriticalAxe(page);
  await openUserMenu(page);
  await expectNoCriticalAxe(page);
  await chooseTheme(page, "dark");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expectNoCriticalAxe(page);
  await openUserMenu(page);
  await expectNoCriticalAxe(page);
  await chooseTheme(page, "ops");
  await expect(page.locator("html")).not.toHaveClass(/dark/);
});
