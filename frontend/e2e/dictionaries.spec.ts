import { expect, test } from "./fixtures";
import {
  chooseOption,
  confirmAction,
  confirmDeleteDictionary,
  createDictionary,
  createSnapshotlessDictionary,
  login,
  openDictionary,
  uniqueName,
} from "./helpers";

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

test("создание на границе имени, пустого заголовка и пресета start_end", async ({
  page,
}) => {
  const suffix = Date.now().toString(36);
  const name =
    `ui_${suffix}${"a".repeat(Math.max(0, 63 - 3 - suffix.length))}`.slice(
      0,
      63,
    );
  await page.getByTestId("create-dictionary").click();
  await page.getByTestId("dict-name").fill(name);
  await page.getByTestId("dict-title").fill("");
  await chooseOption(page, "dict-historized", "scd2");
  await chooseOption(page, "validity-preset", "start_end");
  await page.getByTestId("create-submit").click();
  await expect(page.getByTestId(`dict-link-${name}`)).toBeVisible();
  await openDictionary(page, name);
  await expect(page.getByTestId("page-header")).toContainText(name);
  await expect(
    page.getByRole("columnheader", { name: "start_dttm" }),
  ).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "end_dttm" }),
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

test("пустой справочник виден в каталоге и удаляется отовсюду", async ({
  page,
}) => {
  const name = uniqueName("ui_empty");
  createSnapshotlessDictionary(name);
  await page.reload();
  await expect(page.getByTestId("app-shell")).toBeVisible();
  await page.getByTestId("catalog-search").fill(name);
  await expect(page.getByTestId(`dict-link-${name}`)).toBeVisible();
  await openDictionary(page, name);
  await expect(page.getByTestId("records-empty")).toHaveText(
    "В справочнике пока нет записей.",
  );
  await page.getByTestId("delete-dictionary").click();
  await expect(page.getByTestId("delete-dict-impact")).toContainText(
    "Записей в таблице: 0",
  );
  await expect(page.getByTestId("delete-dict-impact")).toContainText(
    "Снимков истории: 0",
  );
  await confirmDeleteDictionary(page, name);
  await expect(page.getByTestId(`dict-link-${name}`)).toHaveCount(0);
  const tokenBody = new URLSearchParams({
    grant_type: "password",
    client_id: "dict-e2e",
    client_secret: "dict-e2e-secret",
    username: "admin",
    password: "admin",
  });
  const tokenResponse = await fetch(
    "http://localhost:8081/realms/dictionaries/protocol/openid-connect/token",
    { method: "POST", body: tokenBody },
  );
  const token = ((await tokenResponse.json()) as { access_token: string })
    .access_token;
  const gone = await fetch(
    `http://localhost:8080/api/v1/dictionaries/${name}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  expect(gone.status).toBe(404);
});

test("удаление таблицы подтверждается и отменяется", async ({ page }) => {
  const name = uniqueName("ui_del");
  await createDictionary(page, { name, historized: false });
  await page.getByTestId("delete-dictionary").click();
  await expect(page.getByRole("alertdialog")).toContainText(
    `Удалить таблицу «${name}»?`,
  );
  await expect(page.getByTestId("delete-dict-name")).toBeVisible();
  await confirmAction(page, false);
  await expect(page.getByTestId(`dict-link-${name}`)).toBeVisible();
  await page.getByTestId("delete-dictionary").click();
  await expect(page.getByRole("alertdialog")).toContainText(
    `Удалить таблицу «${name}»?`,
  );
  await confirmDeleteDictionary(page, name);
  await expect(page.getByTestId(`dict-link-${name}`)).toHaveCount(0);
});
