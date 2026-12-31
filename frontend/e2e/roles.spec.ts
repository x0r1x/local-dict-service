import { expect, test } from "./fixtures";
import { login, openDictionary, users } from "./helpers";

test("admin видит создание, удаление, схему и откат", async ({ page }) => {
  await login(page, users.admin.username, users.admin.password);
  await expect(page.getByTestId("create-dictionary")).toBeEnabled();
  await expect(page.getByTestId("create-denied")).toHaveCount(0);
  await openDictionary(page, "products");
  await expect(page.getByTestId("delete-dictionary")).toBeEnabled();
  await expect(page.getByTestId("tab-import")).toBeEnabled();
  await expect(page.getByTestId("add-record")).toBeEnabled();
  await page.getByTestId("tab-schema").click();
  await expect(page.getByTestId("save-schema")).toBeVisible();
  await page.getByTestId("tab-history").click();
  await expect(page.getByTestId("snapshot-rollback").first()).toBeVisible();
});

test("user может менять записи и импорт, но не создавать справочник", async ({
  page,
}) => {
  await login(page, users.user.username, users.user.password);
  await expect(page.getByTestId("create-dictionary")).toBeDisabled();
  await expect(page.getByTestId("create-denied")).toHaveText(
    "Создание справочника недоступно для этой роли.",
  );
  await expect(page.getByTestId("create-dictionary")).toHaveAttribute(
    "aria-describedby",
    "create-denied",
  );
  await openDictionary(page, "products");
  await expect(page.getByTestId("delete-dictionary")).toHaveCount(0);
  await expect(page.getByTestId("tab-import")).toBeEnabled();
  await expect(page.getByTestId("add-record")).toBeEnabled();
  await page.getByTestId("tab-schema").click();
  await expect(page.getByTestId("save-schema")).toHaveCount(0);
  await page.getByTestId("tab-history").click();
  await expect(page.getByTestId("snapshot-rollback")).toHaveCount(0);
});

test("viewer видит отключённые действия записи", async ({ page }) => {
  await login(page, users.viewer.username, users.viewer.password);
  await expect(page.getByTestId("create-dictionary")).toBeDisabled();
  await expect(page.getByTestId("create-denied")).toHaveText(
    "Создание справочника недоступно для этой роли.",
  );
  await expect(page.getByTestId("create-dictionary")).toHaveAttribute(
    "aria-describedby",
    "create-denied",
  );
  await openDictionary(page, "products");
  await expect(page.getByTestId("delete-dictionary")).toHaveCount(0);
  await expect(page.getByTestId("tab-import")).toBeDisabled();
  await page.getByTestId("record-actions").first().click();
  await expect(page.getByTestId("record-edit")).toBeDisabled();
  await expect(page.getByTestId("record-delete")).toBeDisabled();
  await expect(page.getByTestId("add-record")).toBeDisabled();
  await expect(page.getByTestId("viewer-readonly")).toHaveText(
    "Просмотр, поиск и выгрузка доступны. Изменение записей недоступно.",
  );
  await page.keyboard.press("Escape");
  const row = page.getByTestId("record-row").first();
  await expect(row).not.toHaveAttribute("aria-label");
  await expect(row).not.toHaveAttribute("aria-haspopup");
  await expect(row).toHaveAttribute("aria-describedby", "record-row-hint");
  await row.getByRole("cell").nth(1).click();
  await expect(page.getByTestId("record-panel")).toBeVisible();
  await expect(page.getByTestId("record-panel")).toContainText(
    "Просмотр записи. Изменение недоступно.",
  );
  await expect(page.getByTestId("field-sku")).toBeDisabled();
  await expect(page.getByTestId("field-title")).toBeDisabled();
  await expect(page.getByTestId("field-price")).toBeDisabled();
  await expect(page.getByTestId("record-save")).toHaveCount(0);
  await page.getByTestId("record-cancel").click();
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
});

test("viewer получает понятный 403 при прямой записи через API", async ({
  page,
  request,
}) => {
  await login(page, users.viewer.username, users.viewer.password);
  const pending = page.waitForRequest((item) =>
    Boolean(item.headers().authorization),
  );
  await page.reload();
  const token = (await pending).headers().authorization;
  const origin = test.info().project.use.baseURL || "http://localhost:8080";
  const response = await request.post(`${origin}/api/v1/dictionaries`, {
    headers: { Authorization: token, "Content-Type": "application/json" },
    data: {
      name: "forbidden_dict",
      title: "x",
      description: "",
      fields: [
        {
          name: "code",
          type: "string",
          required: true,
          primary_key: true,
          unique: true,
          description: "",
        },
      ],
      comment: "x",
    },
  });
  expect(response.status()).toBe(403);
  const body = await response.json();
  expect(String(body.detail)).toMatch(/прав|запрещ|Недостаточно/i);
  await page.goto("/#products");
  await expect(page.getByTestId("app-shell")).toBeVisible();
  await expect(page.getByTestId("create-dictionary")).toBeDisabled();
});
