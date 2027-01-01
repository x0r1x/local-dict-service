import { expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const users = {
  admin: { username: "admin", password: "admin", role: "admin" },
  user: { username: "editor", password: "editor", role: "user" },
  viewer: { username: "viewer", password: "viewer", role: "viewer" },
} as const;

export async function waitForSettledUi(page: Page) {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (animation) =>
          animation.playState !== "running" &&
          animation.playState !== "pending",
      ),
  );
}

function isLogoutFinalUrl(url: URL) {
  return url.pathname.includes("/protocol/openid-connect/auth");
}

async function logoutRedirectPending(page: Page) {
  const href = page.url();
  if (href.includes("/protocol/openid-connect/auth")) return true;
  if (href.includes("/protocol/openid-connect/logout")) return true;
  if (!href.startsWith("http://") && !href.startsWith("https://")) return false;
  try {
    return await page.evaluate(() => {
      if (document.documentElement.dataset.logoutPending === "1") return true;
      const shell = document.querySelector("[data-testid='app-shell']");
      if (sessionStorage.getItem("logoutPending") === "1" && !shell) return true;
      const onApp =
        (location.protocol === "http:" || location.protocol === "https:") &&
        !location.pathname.includes("/protocol/openid-connect/");
      return Boolean(
        onApp && !shell && !document.querySelector("#username"),
      );
    });
  } catch {
    return true;
  }
}

export async function login(page: Page, username: string, password: string) {
  if (await logoutRedirectPending(page)) {
    await page.waitForURL(isLogoutFinalUrl);
  }
  await page.context().clearCookies();
  await page.goto("/");
  await page.locator("#username").fill(username);
  await page.locator("#password").fill(password);
  await page.locator("#kc-login").click();
  await expect(page.getByTestId("app-shell")).toBeVisible();
}

export async function chooseOption(page: Page, testId: string, value: string) {
  await page.getByTestId(testId).click();
  await page.locator(`[role="option"][data-value="${value}"]`).click();
}

export async function confirmAction(page: Page, accept: boolean) {
  await page.getByTestId(accept ? "confirm-accept" : "confirm-cancel").click();
}

export async function confirmDeleteDictionary(page: Page, name: string) {
  await expect(page.getByTestId("delete-dict-impact")).toBeVisible();
  await expect(page.getByTestId("delete-dict-impact-loading")).toHaveCount(0);
  await page.getByTestId("delete-dict-name").fill(name);
  await expect(page.getByTestId("confirm-accept")).toBeEnabled();
  await page.getByTestId("confirm-accept").click();
}

export async function clickRowAction(page: Page, testId: string, index = 0) {
  await page.getByTestId("record-actions").nth(index).click();
  await page.getByTestId(testId).click();
}

export async function openCreatePanel(page: Page) {
  await page.getByTestId("add-record").click();
  await expect(page.getByTestId("record-panel")).toBeVisible();
}

export async function closeRecordPanel(page: Page) {
  if ((await page.getByTestId("record-panel").count()) === 0) return;
  await page.getByTestId("record-cancel").click();
  if (await page.getByTestId("confirm-accept").isVisible()) {
    await page.getByTestId("confirm-accept").click();
  }
  await expect(page.getByTestId("record-panel")).toHaveCount(0);
}

export async function confirmRecordDelete(
  page: Page,
  key: string,
  accept: boolean,
) {
  if (!accept) {
    await confirmAction(page, false);
    return;
  }
  await page.getByTestId("delete-key").fill(key);
  await confirmAction(page, true);
}

export function visibleTestId(page: Page, testId: string) {
  return page.locator(`[data-testid="${testId}"]:visible`);
}

export async function chooseTheme(page: Page, theme: "ops" | "dark") {
  const id = theme === "dark" ? "theme-dark" : "theme-ops";
  const visible = visibleTestId(page, id);
  const openedMenu = (await visible.count()) === 0;
  if (openedMenu) {
    await page.getByTestId("user-menu").click();
  }
  await visibleTestId(page, id).click();
  if (openedMenu) {
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("logout")).toBeHidden();
  }
}

export async function openUserMenu(page: Page) {
  if (!(await page.getByTestId("logout").isVisible())) {
    await page.getByTestId("user-menu").click();
  }
  await expect(page.getByTestId("logout")).toBeVisible();
}

export async function openCatalog(page: Page) {
  const search = page.getByTestId("catalog-search");
  if (!(await search.isVisible())) {
    await page.getByTestId("catalog-menu").click();
  }
  await expect(search).toBeVisible();
}

export function dictionaryRecordsPath(schema: string, name: string) {
  return `/dictionaries/${schema}/${name}/records`;
}

export async function expectDictionaryTab(
  page: Page,
  name: string,
  tab: "records" | "schema" | "import" | "history" = "records",
) {
  await expect(page).toHaveURL(
    new RegExp(`/dictionaries/[^/?#]+/${name}/${tab}(?:[?#]|$)`),
  );
}

export async function openDictionary(page: Page, name: string) {
  await openCatalog(page);
  const link = page.getByTestId(`dict-link-${name}`);
  await expect(link).toHaveAttribute(
    "href",
    new RegExp(`/dictionaries/[^/?#]+/${name}/records$`),
  );
  await link.click();
  await expect(page.getByTestId("records-table")).toBeVisible();
  await expectDictionaryTab(page, name, "records");
}

export function uniqueName(prefix: string) {
  return `${prefix}_${Date.now().toString(36)}_${Math.floor(Math.random() * 1000)}`;
}

export function createSnapshotlessDictionary(name: string) {
  const script = `
from dict_service.config import Settings
from dict_service.domain.models import FieldSchema, FieldType
from dict_service.infrastructure.iceberg import IcebergDictionaryStore

settings = Settings(
    seed_demo=False,
    s3_access_key="dict-service",
    s3_secret_key="dict-service-secret",
)
store = IcebergDictionaryStore(settings)
ident = "dicts." + ${JSON.stringify(name)}
try:
    store._catalog.drop_table(ident)
except Exception:
    pass
store._catalog.create_table(
    ident,
    schema=store._schema([
        FieldSchema("code", FieldType.STRING, required=True, primary_key=True),
        FieldSchema("name", FieldType.STRING, required=True),
    ]),
    location=f"{settings.warehouse_uri.rstrip('/')}/dicts/" + ${JSON.stringify(name)},
    properties={"dict.title": "Без снимка", "dict.schema": "dicts", "format-version": "2"},
)
`;
  execFileSync("uv", ["run", "python", "-c", script], {
    cwd: path.resolve("..", "backend"),
    env: {
      ...process.env,
      HIVE_URI: process.env.HIVE_URI || "thrift://localhost:9083",
      S3_ENDPOINT: process.env.S3_ENDPOINT || "http://localhost:9000",
    },
  });
}

export async function createDictionary(
  page: Page,
  options: {
    name: string;
    historized: boolean;
    custom?: boolean;
    fields?: "basic" | "typed";
  },
) {
  await openCatalog(page);
  await page.getByTestId("create-dictionary").click();
  const schema = page.getByTestId("dict-schema");
  await expect(schema).toBeVisible();
  await expect(schema).toHaveValue("dicts");
  await page.getByTestId("dict-name").fill(options.name);
  await page.getByTestId("dict-title").fill(options.name);
  await chooseOption(
    page,
    "dict-historized",
    options.historized ? "scd2" : "scd1",
  );
  if (options.historized && options.custom) {
    await chooseOption(page, "validity-preset", "custom");
    await page.getByTestId("valid-from").fill("start_at");
    await page.getByTestId("valid-to").fill("end_at");
  }
  if (options.fields === "typed") {
    await page.getByTestId("schema-add-field").click();
    await page.getByTestId("schema-name-2").fill("qty");
    await chooseOption(page, "schema-type-2", "int");
    await page.getByTestId("schema-add-field").click();
    await page.getByTestId("schema-name-3").fill("active");
    await chooseOption(page, "schema-type-3", "boolean");
    await page.getByTestId("schema-add-field").click();
    await page.getByTestId("schema-name-4").fill("released");
    await chooseOption(page, "schema-type-4", "date");
  }
  await page.getByTestId("create-submit").click();
  await openCatalog(page);
  const link = page.getByTestId(`dict-link-${options.name}`);
  await expect(link).toBeVisible();
  await link.scrollIntoViewIfNeeded();
  await openDictionary(page, options.name);
}

export function writeTemp(name: string, content: string | Buffer) {
  const file = path.join(os.tmpdir(), name);
  fs.writeFileSync(file, content);
  return file;
}

export function writeXlsx(name: string, rows: Record<string, string>[]) {
  const file = path.join(os.tmpdir(), name);
  const script = `
import pandas as pd
pd.DataFrame(${JSON.stringify(rows)}).to_excel(${JSON.stringify(file)}, index=False)
`;
  execFileSync("uv", ["run", "python", "-c", script], {
    cwd: path.resolve("..", "backend"),
  });
  return file;
}

export function writeXlsxDateCells(
  name: string,
  rows: {
    code: string;
    name: string;
    qty: string;
    active: string;
    released: string;
  }[],
) {
  const file = path.join(os.tmpdir(), name);
  const script = `
from datetime import datetime
from openpyxl import Workbook

workbook = Workbook()
sheet = workbook.active
sheet.append(["code", "name", "qty", "active", "released"])
for row in ${JSON.stringify(rows)}:
    year, month, day = (int(part) for part in row["released"].split("-"))
    sheet.append([
        row["code"],
        row["name"],
        row["qty"],
        row["active"],
        datetime(year, month, day),
    ])
workbook.save(${JSON.stringify(file)})
`;
  execFileSync("uv", ["run", "python", "-c", script], {
    cwd: path.resolve("..", "backend"),
  });
  return file;
}
