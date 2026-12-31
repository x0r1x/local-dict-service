import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./fixtures";
import {
  chooseTheme,
  login,
  openCatalog,
  openDictionary,
  uniqueName,
  users,
} from "./helpers";

const SCHEMA_HINT =
  "Схему создаёт администратор системы. Сервис схему не создаёт. В списке схемы, которые каталог показывает учётке сервиса. Начните вводить имя, чтобы отфильтровать список.";

async function expectNoCriticalAxe(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(
    results.violations.filter((item) =>
      ["critical", "serious"].includes(item.impact || ""),
    ),
    JSON.stringify(results.violations, null, 2),
  ).toEqual([]);
}

async function openCreate(page: Page) {
  await openCatalog(page);
  await page.getByTestId("create-dictionary").click();
  await expect(page.getByTestId("dict-schema")).toBeVisible();
}

async function adminToken() {
  const body = new URLSearchParams({
    grant_type: "password",
    client_id: "dict-e2e",
    client_secret: "dict-e2e-secret",
    username: "admin",
    password: "admin",
  });
  const response = await fetch(
    "http://localhost:8081/realms/dictionaries/protocol/openid-connect/token",
    { method: "POST", body },
  );
  return ((await response.json()) as { access_token: string }).access_token;
}

async function chooseSchema(page: Page, name: string) {
  const field = page.getByTestId("dict-schema");
  await field.click();
  await field.fill(name);
  await page.getByRole("option", { name, exact: true }).click();
  await expect(field).toHaveValue(name);
}

test("admin выбирает схему в combobox и создаёт справочник в ops", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  const token = await adminToken();
  const listed = await fetch("http://localhost:8080/api/v1/schemas", {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(listed.status).toBe(200);
  const payload = (await listed.json()) as { items: { name: string }[] };
  expect(payload.items.map((item) => item.name)).toEqual([
    "default",
    "dicts",
    "ops",
  ]);

  await openCreate(page);
  const schema = page.getByTestId("dict-schema");
  await expect(schema).toHaveAttribute("role", "combobox");
  await expect(schema).toHaveAttribute("aria-required", "true");
  await expect(schema).toHaveAttribute("aria-autocomplete", "list");
  await expect(schema).toHaveValue("dicts");
  await expect(page.getByText(SCHEMA_HINT)).toBeVisible();
  await expect(page.getByTestId("create-submit")).toHaveText(
    "Создать справочник",
  );
  await expect(page.getByRole("button", { name: "Создать схему" })).toHaveCount(
    0,
  );

  await schema.click();
  await expect(schema).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("option", { name: "default" })).toBeVisible();
  await expect(page.getByRole("option", { name: "dicts" })).toBeVisible();
  await expect(page.getByRole("option", { name: "ops" })).toBeVisible();

  await schema.fill("op");
  await expect(page.getByRole("option", { name: "ops" })).toBeVisible();
  await expect(page.getByRole("option", { name: "dicts" })).toHaveCount(0);
  await expect(page.locator("mark")).toContainText("op");

  const name = uniqueName("ui_regions");
  await page.getByRole("option", { name: "ops" }).click();
  await page.getByTestId("dict-name").fill(name);
  await page.getByTestId("dict-title").fill(name);
  await page.getByTestId("create-submit").click();
  await openCatalog(page);
  await page.getByTestId("catalog-search").fill(name);
  await expect(page.getByTestId(`dict-link-${name}`)).toContainText(
    `ops.${name}`,
  );
  await openDictionary(page, name);
  await expect(page.getByTestId("page-header")).toContainText(`ops.${name}`);

  const fetched = await fetch(
    `http://localhost:8080/api/v1/dictionaries/${name}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const body = (await fetched.json()) as {
    schema: string;
    qualified_name: string;
    location: string;
  };
  expect(body.schema).toBe("ops");
  expect(body.qualified_name).toBe(`ops.${name}`);
  expect(body.location.endsWith(`/${name}`)).toBeTruthy();
  expect(body.location).toContain("/ops.db/");
});

test("демо Страны читается как dicts.countries", async ({ page }) => {
  await login(page, "admin", "admin");
  await openCatalog(page);
  await expect(page.getByTestId("dict-link-countries")).toContainText(
    "dicts.countries · 5",
  );
  await openDictionary(page, "countries");
  await expect(page.getByTestId("page-header")).toContainText(
    "dicts.countries",
  );
  await expect(page.getByTestId("records-table")).toBeVisible();
});

test("поиск схемы без учёта регистра и пустой результат", async ({ page }) => {
  await login(page, "admin", "admin");
  await openCreate(page);
  const schema = page.getByTestId("dict-schema");
  await schema.click();
  await schema.fill("DI");
  await expect(page.getByRole("option", { name: "dicts" })).toBeVisible();
  await expect(page.locator("mark")).toContainText(/di/i);

  await schema.fill("zzz");
  await expect(page.getByText("Ничего не найдено")).toBeVisible();
  await expect(page.getByRole("option", { name: /Создать/ })).toHaveCount(0);
  const posts: string[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().includes("/api/v1/dictionaries")
    ) {
      posts.push(request.url());
    }
  });
  await page.getByTestId("dict-name").fill(uniqueName("ui_zzz"));
  await page.getByTestId("create-submit").click();
  await expect(page.getByTestId("create-error")).toHaveText(
    "Выберите схему из списка.",
  );
  expect(posts).toEqual([]);
});

test("набранная ops-new не выбирает ops и не создаёт схему", async ({
  page,
}) => {
  await login(page, "admin", "admin");
  await openCreate(page);
  const schema = page.getByTestId("dict-schema");
  await expect(schema).toHaveValue("dicts");
  await schema.click();
  await schema.fill("ops-new");
  await page.getByTestId("dict-name").click();
  await expect(schema).toHaveValue("dicts");
  await expect(page.getByRole("option", { name: "ops-new" })).toHaveCount(0);
});

test("клавиатура combobox схемы", async ({ page }) => {
  await login(page, "admin", "admin");
  await openCreate(page);
  const schema = page.getByTestId("dict-schema");
  await schema.focus();
  await expect(schema).toHaveAttribute("aria-expanded", "false");
  await schema.press("Home");
  await expect(schema).toHaveAttribute("aria-expanded", "false");
  await schema.press("End");
  await expect(schema).toHaveAttribute("aria-expanded", "false");
  await schema.click();
  await expect(schema).toHaveAttribute("aria-expanded", "true");
  await expect(schema).toHaveAttribute("aria-activedescendant", /.+/);
  await schema.press("Home");
  await schema.press("Enter");
  await expect(schema).toHaveValue("default");

  await schema.click();
  await expect(schema).toHaveAttribute("aria-expanded", "true");
  await schema.press("End");
  await schema.press("Enter");
  await expect(schema).toHaveValue("ops");

  await schema.click();
  await expect(schema).toHaveAttribute("aria-expanded", "true");
  await schema.press("ArrowUp");
  await schema.press("Enter");
  await expect(schema).toHaveValue("dicts");

  await schema.click();
  await expect(schema).toHaveAttribute("aria-expanded", "true");
  await schema.fill("d");
  await schema.press("Escape");
  await expect(schema).toHaveAttribute("aria-expanded", "false");
  await expect(schema).toHaveValue("dicts");
});

test("одна схема выбирается сразу", async ({ page }) => {
  await page.route("**/api/v1/schemas", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items: [{ name: "only_schema" }] }),
    });
  });
  await login(page, "admin", "admin");
  await openCreate(page);
  const schema = page.getByTestId("dict-schema");
  await expect(schema).toHaveValue("only_schema");
  await schema.click();
  await expect(page.getByRole("option", { name: "only_schema" })).toBeVisible();
});

test("тысяча схем фильтруется до одного пункта", async ({ page }) => {
  const items = Array.from({ length: 1000 }, (_, index) => ({
    name: `schema_${String(index).padStart(4, "0")}`,
  }));
  await page.route("**/api/v1/schemas", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items }),
    });
  });
  await login(page, "admin", "admin");
  await openCreate(page);
  const schema = page.getByTestId("dict-schema");
  await schema.click();
  await schema.fill("ScHeMa_0999");
  await expect(page.getByRole("option")).toHaveCount(1);
  await expect(page.getByRole("option", { name: "schema_0999" })).toBeVisible();
  await schema.press("ArrowDown");
  await schema.press("Enter");
  await expect(schema).toHaveValue("schema_0999");
});

test("пустой список схем блокирует создание", async ({ page }) => {
  await page.route("**/api/v1/schemas", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items: [] }),
    });
  });
  await login(page, "admin", "admin");
  await openCreate(page);
  await expect(page.getByRole("alert")).toContainText(
    "Нет разрешённых схем. Обратитесь к администратору системы.",
  );
  await expect(page.getByTestId("dict-schema")).toBeDisabled();
  await expect(page.getByTestId("create-submit")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Создать схему" })).toHaveCount(
    0,
  );
});

test("ответ 403 остаётся на форме и перечитывает схемы", async ({ page }) => {
  let schemaReads = 0;
  await page.route("**/api/v1/schemas", async (route) => {
    schemaReads += 1;
    await route.continue();
  });
  await page.route("**/api/v1/dictionaries", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 403,
      contentType: "application/problem+json",
      body: JSON.stringify({
        detail: "Схема ops недоступна. Выберите схему из списка разрешённых.",
        code: "forbidden",
        status: 403,
      }),
    });
  });
  await login(page, "admin", "admin");
  await openCreate(page);
  const before = schemaReads;
  await chooseSchema(page, "ops");
  await page.getByTestId("dict-name").fill(uniqueName("ui_denied"));
  await page.getByTestId("create-submit").click();
  await expect(page.getByTestId("create-error")).toContainText(
    "Схема ops недоступна",
  );
  await expect(page.getByTestId("dict-schema")).toBeVisible();
  expect(schemaReads).toBeGreaterThan(before);
});

test("отмена закрывает форму без создания", async ({ page }) => {
  await login(page, "admin", "admin");
  await openCreate(page);
  await page.getByTestId("create-cancel").click();
  await expect(page.getByTestId("dict-schema")).toHaveCount(0);
});

test("узкий экран показывает поле схемы и кнопку создания", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin", "admin");
  await openCreate(page);
  const schema = page.getByTestId("dict-schema");
  await expect(schema).toBeVisible();
  await schema.click();
  await expect(page.getByRole("option", { name: "dicts" })).toBeVisible();
  await expect(page.getByText(SCHEMA_HINT)).toBeVisible();
  await expect(page.getByTestId("create-submit")).toBeVisible();
  const form = page
    .getByTestId("dict-schema")
    .locator("xpath=ancestor::div[1]");
  const box = await form.boundingBox();
  expect(box).toBeTruthy();
  expect((box?.x || 0) + (box?.width || 0)).toBeLessThanOrEqual(390);
});

test("axe формы схемы в обеих темах на 1440 и 390", async ({ page }) => {
  await login(page, "admin", "admin");
  for (const theme of ["theme-ops", "theme-dark"] as const) {
    for (const size of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(size);
      await chooseTheme(page, theme === "theme-dark" ? "dark" : "ops");
      await openCreate(page);
      await expect(page.getByTestId("create-submit")).toBeEnabled();
      await expect(page.getByTestId("create-submit")).toHaveCSS("opacity", "1");
      await expectNoCriticalAxe(page);
      await page.getByTestId("dict-schema").click();
      await page.getByTestId("dict-schema").fill("di");
      await expectNoCriticalAxe(page);
      await page.getByTestId("dict-schema").fill("zzz");
      await expect(page.getByText("Ничего не найдено")).toBeVisible();
      await expectNoCriticalAxe(page);
      await page.getByTestId("create-cancel").click();
    }
  }

  await page.route("**/api/v1/schemas", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items: [] }),
    });
  });
  await page.reload();
  await expect(page.getByTestId("app-shell")).toBeVisible();
  for (const theme of ["theme-ops", "theme-dark"] as const) {
    for (const size of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(size);
      await chooseTheme(page, theme === "theme-dark" ? "dark" : "ops");
      await openCreate(page);
      await expect(page.getByRole("alert")).toBeVisible();
      await expectNoCriticalAxe(page);
      await page.getByTestId("create-cancel").click();
    }
  }
});

test("editor и viewer не читают список схем", async ({ page, request }) => {
  await login(page, users.user.username, users.user.password);
  const pending = page.waitForRequest((item) =>
    Boolean(item.headers().authorization),
  );
  await page.reload();
  const token = (await pending).headers().authorization;
  const origin = test.info().project.use.baseURL || "http://localhost:8080";
  const editor = await request.get(`${origin}/api/v1/schemas`, {
    headers: { Authorization: token || "" },
  });
  expect(editor.status()).toBe(403);

  await login(page, users.viewer.username, users.viewer.password);
  const viewerPending = page.waitForRequest((item) =>
    Boolean(item.headers().authorization),
  );
  await page.reload();
  const viewerToken = (await viewerPending).headers().authorization;
  const viewer = await request.get(`${origin}/api/v1/schemas`, {
    headers: { Authorization: viewerToken || "" },
  });
  expect(viewer.status()).toBe(403);
});
