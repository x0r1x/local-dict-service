import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./fixtures";
import { formatBusinessMoment } from "../src/shared/lib/datetime";
import {
  chooseOption,
  chooseTheme,
  clickRowAction,
  confirmAction,
  createDictionary,
  login,
  openCreatePanel,
  openDictionary,
  uniqueName,
  waitForSettledUi,
} from "./helpers";

const ZONE = "Europe/Moscow";
const COPY_OK = "ID скопирован";
const COPY_FAIL = "Не удалось скопировать ID";
const ROLLBACK_BODY =
  "Текущее состояние таблицы будет заменено выбранным снимком. Текущие данные сохранятся в истории снимков.";

test.use({ actionTimeout: 15_000 });

type SnapshotRow = {
  snapshot_id: string;
  parent_id: string | null;
  timestamp: string;
  operation: string;
  author: string;
  comment: string;
  summary: Record<string, string>;
  is_current: boolean;
};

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
  const payload = (await response.json()) as { access_token: string };
  return payload.access_token;
}

async function listSnapshots(name: string) {
  const token = await adminToken();
  const response = await fetch(
    `http://localhost:8080/api/v1/dictionaries/${name}/snapshots`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  expect(response.ok).toBeTruthy();
  return (await response.json()) as SnapshotRow[];
}

function snapshotsGet(name: string) {
  return new RegExp(`/api/v1/dictionaries/${name}/snapshots`);
}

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

async function seedHistory(
  page: Page,
  options: { historized?: boolean; records?: number } = {},
) {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_hist");
  await createDictionary(page, {
    name,
    historized: Boolean(options.historized),
  });
  const count = options.records ?? 1;
  for (let index = 0; index < count; index += 1) {
    await openCreatePanel(page);
    await page.getByTestId("field-code").fill(`H-${index + 1}`);
    await page.getByTestId("field-name").fill(`Строка ${index + 1}`);
    if (options.historized) {
      await page.getByTestId("effective-at").fill("10.06.2024 08:00");
    }
    await page.getByTestId("record-insert").click();
    await expect(page.getByTestId("records-table")).toContainText(
      `H-${index + 1}`,
    );
  }
  return name;
}

async function openHistory(page: Page) {
  await page.getByTestId("tab-history").click();
  await expect(page.getByTestId("snapshot-open").first()).toBeVisible();
}

function visibleCopy(page: Page) {
  return page.locator(
    '[data-testid="snapshot-copy"]:visible, [data-testid="snapshot-copy-mobile"]:visible',
  );
}

function visibleOpen(page: Page) {
  return page.locator('[data-testid="snapshot-open"]:visible');
}

function visibleRollback(page: Page) {
  return page.locator(
    '[data-testid="snapshot-rollback"]:visible, [data-testid="snapshot-rollback-mobile"]:visible',
  );
}

async function expectShortId(page: Page, snapshotId: string) {
  const shortId = page.locator('[data-testid="snapshot-id"]:visible').first();
  await expect(shortId).toHaveText(snapshotId.slice(-6));
  await expect(shortId).not.toContainText("…");
  expect((await shortId.innerText()).trim()).toHaveLength(6);
}

async function expectBusinessDate(page: Page, timestamp: string) {
  const formatted = formatBusinessMoment(timestamp, ZONE);
  const locale = new Date(timestamp).toLocaleString("ru-RU");
  const surface = page.locator(
    '[data-testid="history-table"]:visible, [data-testid="history-card"]:visible',
  );
  await expect(surface.first()).toContainText(formatted);
  if (locale !== formatted) {
    await expect(surface.first()).not.toContainText(locale);
  }
}

async function fulfillSnapshots(
  page: Page,
  name: string,
  mutate: (items: SnapshotRow[]) => SnapshotRow[],
) {
  await page.route(snapshotsGet(name), async (route) => {
    const response = await route.fetch();
    const items = (await response.json()) as SnapshotRow[];
    await route.fulfill({ response, json: mutate(items) });
  });
}

test("история: дата, короткий id, копирование", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const name = await seedHistory(page);
  const snapshots = await listSnapshots(name);
  const current = snapshots.find((item) => item.is_current) ?? snapshots[0];
  await openHistory(page);
  await expect(page.getByTestId("history-table")).toBeVisible();
  await expect(page.getByTestId("history-table")).toContainText("Когда");
  await expect(page.getByTestId("history-table")).toContainText("Операция");
  await expect(page.getByTestId("history-table")).toContainText("Кто");
  await expect(page.getByTestId("history-table")).toContainText("Комментарий");
  await expectBusinessDate(page, current.timestamp);
  await expect(page.getByTestId("snapshot-relative").first()).toBeVisible();
  await expect(page.getByTestId("history-table")).toContainText("Текущий");
  await expect(page.getByTestId("snapshot-copy-status")).toHaveAttribute(
    "aria-live",
    "polite",
  );
  await expect(page.getByTestId("snapshot-copy-status")).toHaveAttribute(
    "role",
    "status",
  );
  await expectShortId(page, current.snapshot_id);
  const shortId = (
    await page.getByTestId("snapshot-id").first().innerText()
  ).trim();
  expect(shortId).toHaveLength(6);
  expect(shortId).not.toContain("…");
  await page.getByTestId("snapshot-copy").first().click();
  await expect(page.getByTestId("snapshot-copy-status")).toHaveText(COPY_OK);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.slice(-6)).toBe(shortId);
  expect(copied.length).toBeGreaterThan(6);
  expect(copied).toBe(current.snapshot_id);
});

test("повторное копирование снова пишет ID скопирован", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await seedHistory(page);
  await openHistory(page);
  await page.getByTestId("snapshot-copy").first().click();
  await expect(page.getByTestId("snapshot-copy-status")).toHaveText(COPY_OK);
  await page.getByTestId("snapshot-copy").first().click();
  await expect(page.getByTestId("snapshot-copy-status")).toHaveText(COPY_OK);
});

test("нет clipboard: запасной путь", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await login(page, "admin", "admin");
  const name = uniqueName("ui_clip");
  await createDictionary(page, { name, historized: false });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined });
  });
  await page.reload();
  await expect(page.getByTestId("app-shell")).toBeVisible();
  await openDictionary(page, name);
  await openHistory(page);
  const snapshots = await listSnapshots(name);
  const current = snapshots.find((item) => item.is_current) ?? snapshots[0];
  await expectShortId(page, current.snapshot_id);
  await page.getByTestId("snapshot-copy").first().click();
  await expect(page.getByTestId("snapshot-copy-status")).toHaveText(COPY_OK);
});

test("оба способа копирования недоступны", async ({ page }) => {
  await login(page, "admin", "admin");
  const name = uniqueName("ui_copyfail");
  await createDictionary(page, { name, historized: false });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined });
    document.execCommand = () => false;
  });
  await page.reload();
  await expect(page.getByTestId("app-shell")).toBeVisible();
  await openDictionary(page, name);
  await openHistory(page);
  await page.getByTestId("snapshot-copy").first().click();
  await expect(page.getByText(COPY_FAIL)).toBeVisible();
  const fallback = page.getByTestId("snapshot-id-fallback");
  await expect(fallback).toBeVisible();
  const snapshots = await listSnapshots(name);
  const current = snapshots.find((item) => item.is_current) ?? snapshots[0];
  await expect(fallback).toHaveValue(current.snapshot_id);
});

test("относительное время обновляется через 60 с", async ({ page }) => {
  await page.clock.install();
  const name = await seedHistory(page);
  await openHistory(page);
  const relative = page.getByTestId("snapshot-relative").first();
  await expect(relative).toHaveText("только что");
  const snapshots = await listSnapshots(name);
  const current = snapshots.find((item) => item.is_current) ?? snapshots[0];
  await expectBusinessDate(page, current.timestamp);
  await page.clock.fastForward("01:00");
  await expect(relative).not.toHaveText("только что");
  await expectBusinessDate(page, current.timestamp);
});

test("возврат фокуса окна обновляет относительное время", async ({ page }) => {
  await page.clock.install();
  await seedHistory(page);
  await openHistory(page);
  const relative = page.getByTestId("snapshot-relative").first();
  await expect(relative).toHaveText("только что");
  await page.clock.setSystemTime(new Date(Date.now() + 61_000));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(relative).not.toHaveText("только что");
});

test("операции, автор и комментарий видны в истории", async ({ page }) => {
  const name = await seedHistory(page);
  await openHistory(page);
  await expect(page.getByTestId("history-table")).toContainText(
    "Создание справочника",
  );
  await expect(page.getByTestId("history-table")).toContainText(
    "Добавление записей",
  );
  await expect(page.getByTestId("history-table")).toContainText("admin");
  await expect(page.getByTestId("history-table")).toContainText(
    "создание таблицы",
  );
  await expect(page.getByTestId("history-table")).toContainText("добавление");
  const snapshots = await listSnapshots(name);
  expect(snapshots.some((item) => item.comment === "добавление")).toBeTruthy();
});

test("удаление последней записи SCD1 — видимый итоговый снимок", async ({
  page,
}) => {
  const name = await seedHistory(page);
  await clickRowAction(page, "record-delete");
  await page.getByTestId("delete-key").fill("H-1");
  await confirmAction(page, true);
  await expect(page.getByTestId("records-table")).not.toContainText("H-1");
  const snapshots = await listSnapshots(name);
  expect(
    snapshots.every((item) => item.summary?.["dict.service"] !== "true"),
  ).toBeTruthy();
  const current = snapshots.find((item) => item.is_current) ?? snapshots[0];
  expect(current).toBeTruthy();
  expect(current!.summary?.["dict.service"]).not.toBe("true");
  expect(current!.summary?.["dict.visible"]).toBe("true");
  expect(current!.summary?.operation).toBe("delete");
  await openHistory(page);
  await expect(page.getByTestId("history-table")).toContainText(
    "Удаление записей",
  );
  await expect(page.getByTestId("history-table")).not.toContainText(
    "Служебный шаг записи",
  );
});

test("удаление последней записи без append подписано Удаление записей", async ({
  page,
}) => {
  const name = await seedHistory(page);
  await fulfillSnapshots(page, name, (items) => {
    const current = items.find((item) => item.is_current) ?? items[0];
    const userDelete: SnapshotRow = {
      snapshot_id: "user-delete-no-append",
      parent_id: current?.snapshot_id ?? null,
      timestamp: new Date().toISOString(),
      operation: "delete",
      author: current?.author ?? "admin",
      comment: "удаление",
      summary: { operation: "delete", "total-records": "0" },
      is_current: true,
    };
    return [
      userDelete,
      ...items.map((item) => ({ ...item, is_current: false })),
    ];
  });
  await openHistory(page);
  await expect(page.getByTestId("history-table")).toContainText(
    "Удаление записей",
  );
  await expect(page.getByTestId("history-table")).not.toContainText(
    "Служебный шаг записи",
  );
});

test("служебный шаг записи подписан, dict.service скрыт", async ({ page }) => {
  const name = await seedHistory(page);
  await fulfillSnapshots(page, name, (items) => {
    const parent = items[0];
    const serviceDelete: SnapshotRow = {
      snapshot_id: "svc-delete",
      parent_id: parent?.snapshot_id ?? null,
      timestamp: new Date().toISOString(),
      operation: "delete",
      author: "admin",
      comment: "служебный",
      summary: { operation: "delete", "total-records": "0" },
      is_current: false,
    };
    const serviceAppend: SnapshotRow = {
      snapshot_id: "svc-append",
      parent_id: "svc-delete",
      timestamp: new Date().toISOString(),
      operation: "append",
      author: "admin",
      comment: "служебный",
      summary: { operation: "append" },
      is_current: false,
    };
    const hidden: SnapshotRow = {
      snapshot_id: "service-hidden",
      parent_id: parent?.snapshot_id ?? null,
      timestamp: new Date().toISOString(),
      operation: "append",
      author: "admin",
      comment: "скрытый служебный",
      summary: { "dict.service": "true", operation: "append" },
      is_current: false,
    };
    return [hidden, serviceAppend, serviceDelete, ...items];
  });
  await openHistory(page);
  await expect(page.getByTestId("history-table")).toContainText(
    "Служебный шаг записи",
  );
  await expect(page.getByTestId("history-table")).not.toContainText(
    "скрытый служебный",
  );
  await expect(page.getByTestId("history-table")).not.toContainText(
    "service-hidden",
  );
  await page.getByTestId("diff-left").click();
  await expect(
    page.locator('[role="option"]').filter({ hasText: "service-hidden" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
});

test("overwrite берёт summary.operation, неизвестное значение — Изменение", async ({
  page,
}) => {
  const name = await seedHistory(page);
  await fulfillSnapshots(page, name, (items) =>
    items.map((item, index) => {
      if (index === 0) {
        return {
          ...item,
          operation: "overwrite",
          summary: { ...item.summary, operation: "append" },
        };
      }
      if (index === 1) {
        return { ...item, operation: "mystery-op", comment: "неизвестно" };
      }
      return item;
    }),
  );
  await openHistory(page);
  await expect(page.getByTestId("history-table")).toContainText(
    "Добавление записей",
  );
  await expect(page.getByTestId("history-table")).toContainText("Изменение");
  await expect(page.getByTestId("history-table")).not.toContainText(
    "mystery-op",
  );
});

test("открыть снимок из истории и текущая версия возвращает запись", async ({
  page,
}) => {
  await seedHistory(page);
  await openHistory(page);
  await expect(page.getByTestId("history-table")).toBeVisible();
  await visibleOpen(page).first().click();
  await expect(page.getByTestId("records-table")).toBeVisible();
  await expect(page.getByTestId("snapshot-banner")).toBeVisible();
  await expect(page.getByTestId("add-record")).toBeDisabled();
  await page.getByTestId("tab-history").click();
  await expect(page.getByTestId("history-current")).toBeVisible();
  await page.getByTestId("history-current").click();
  await expect(page.getByTestId("records-table")).toBeVisible();
  await expect(page.getByTestId("snapshot-banner")).toHaveCount(0);
  await expect(page.getByTestId("add-record")).toBeEnabled();
});

test("кнопка истории в шапке открывает вкладку", async ({ page }) => {
  await seedHistory(page);
  await page.getByTestId("page-history").click();
  await expect(page.getByTestId("history-table")).toBeVisible();
  await expect(page.getByTestId("snapshot-copy").first()).toBeVisible();
});

test("откат контурный, диалог с датой timestamp", async ({ page }) => {
  const name = await seedHistory(page, { records: 1 });
  const beforeInsert = await listSnapshots(name);
  await openCreatePanel(page);
  await page.getByTestId("field-code").fill("H-2");
  await page.getByTestId("field-name").fill("Вторая");
  await page.getByTestId("record-insert").click();
  await expect(page.getByTestId("records-table")).toContainText("H-2");
  const snapshots = await listSnapshots(name);
  expect(snapshots).toHaveLength(beforeInsert.length + 1);
  expect(
    snapshots.every((item) => item.summary?.["dict.service"] !== "true"),
  ).toBeTruthy();
  const current = snapshots.find((item) => item.is_current) ?? snapshots[0];
  expect(current).toBeTruthy();
  expect(current!.summary?.["dict.visible"]).toBe("true");
  expect(current!.summary?.operation).toBe("append");
  expect(current!.summary?.["total-records"]).toBe("2");
  const target = snapshots.find(
    (item) => !item.is_current && item.summary?.["total-records"] === "1",
  );
  expect(target).toBeTruthy();
  expect(target!.summary?.["dict.service"]).not.toBe("true");
  await openHistory(page);
  await expect(page.getByTestId("history-table")).toContainText(
    target!.snapshot_id.slice(-6),
  );
  const targetRow = page
    .getByTestId("history-table")
    .getByRole("row")
    .filter({ hasText: target!.snapshot_id.slice(-6) });
  const rollback = targetRow.getByTestId("snapshot-rollback");
  await expect(rollback).toBeVisible();
  await expect(rollback).toHaveAttribute("data-variant", "outline");
  await expect(
    page
      .getByTestId("history-table")
      .getByRole("row")
      .filter({ hasText: "Текущий" })
      .getByTestId("snapshot-rollback"),
  ).toHaveCount(0);
  await rollback.click();
  const formatted = formatBusinessMoment(target!.timestamp, ZONE);
  await expect(page.getByRole("alertdialog")).toContainText(
    `Откатить к состоянию на ${formatted} (${ZONE})?`,
  );
  await expect(page.getByRole("alertdialog")).toContainText(ROLLBACK_BODY);
  await expect(page.getByTestId("confirm-accept")).toHaveText("Откатить");
  await expect(page.getByTestId("confirm-accept")).toHaveAttribute(
    "data-variant",
    "default",
  );
  const accept = await page.getByTestId("confirm-accept").boundingBox();
  const cancel = await page.getByTestId("confirm-cancel").boundingBox();
  expect(accept && cancel).toBeTruthy();
  expect(accept!.y).toBeLessThan(cancel!.y);
  await confirmAction(page, false);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await targetRow.getByTestId("snapshot-rollback").click();
  await confirmAction(page, true);
  await page.getByTestId("tab-records").click();
  await expect(page.getByTestId("page-status")).toContainText("1 записей");
});

test("сравнение снимков и пустой diff", async ({ page }) => {
  await seedHistory(page);
  await openHistory(page);
  await expect(page.getByTestId("history-table")).toBeVisible();
  await expect(page.getByTestId("snapshot-id").first()).toBeVisible();
  await expect(page.getByTestId("diff-run")).toBeDisabled();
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
  await chooseOption(page, "diff-left", values[0]);
  await chooseOption(page, "diff-right", values[0]);
  await expect(page.getByTestId("diff-run")).toBeEnabled();
  await page.getByTestId("diff-run").click();
  await expect(page.getByTestId("diff-result")).toContainText(
    "Добавлено: 0, удалено: 0, изменено: 0",
  );
});

test("редактор открывает историю и копирует, откат скрыт", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const name = await seedHistory(page);
  await login(page, "editor", "editor");
  await openDictionary(page, name);
  await openHistory(page);
  await expect(page.getByTestId("history-table")).toBeVisible();
  await expect(page.getByTestId("snapshot-rollback")).toHaveCount(0);
  await expectShortId(
    page,
    (await listSnapshots(name)).find((item) => item.is_current)!.snapshot_id,
  );
  await page.getByTestId("snapshot-copy").first().click();
  await expect(page.getByTestId("snapshot-copy-status")).toHaveText(COPY_OK);
});

test("наблюдатель читает историю без отката", async ({ page }) => {
  const name = await seedHistory(page);
  await login(page, "viewer", "viewer");
  await openDictionary(page, name);
  await openHistory(page);
  await expect(page.getByTestId("history-table")).toBeVisible();
  await expect(page.getByTestId("snapshot-open").first()).toBeVisible();
  await expect(page.getByTestId("snapshot-rollback")).toHaveCount(0);
  await expect(page.getByTestId("snapshot-copy").first()).toBeVisible();
});

test("на 767 карточки, на 768 таблица", async ({ page }) => {
  await seedHistory(page);
  await openHistory(page);
  await page.setViewportSize({ width: 767, height: 844 });
  await expect(page.getByTestId("history-card").first()).toBeVisible();
  await expect(page.getByTestId("history-table")).toBeHidden();
  await expect(page.getByTestId("snapshot-copy-mobile").first()).toBeVisible();
  await page.setViewportSize({ width: 768, height: 844 });
  await expect(page.getByTestId("history-table")).toBeVisible();
  await expect(page.getByTestId("history-card").first()).toBeHidden();
});

test("на 390 карточки, копирование, открыть и откат", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const name = await seedHistory(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openHistory(page);
  await expect(page.getByTestId("history-card").first()).toBeVisible();
  await expect(page.getByTestId("history-table")).toBeHidden();
  const snapshots = await listSnapshots(name);
  const current = snapshots.find((item) => item.is_current) ?? snapshots[0];
  await expectBusinessDate(page, current.timestamp);
  await expect(page.getByTestId("history-card").first()).toContainText(
    "Текущий",
  );
  await expectShortId(page, current.snapshot_id);
  await page.getByTestId("snapshot-copy-mobile").first().click();
  await expect(page.getByTestId("snapshot-copy-status")).toHaveText(COPY_OK);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.slice(-6)).toBe(current.snapshot_id.slice(-6));
  await expect(visibleRollback(page).first()).toHaveAttribute(
    "data-variant",
    "outline",
  );
  await expect(
    page.getByTestId("snapshot-rollback-mobile").first(),
  ).toBeVisible();
  await visibleOpen(page).first().click();
  await expect(page.getByTestId("snapshot-banner")).toBeVisible();
  await page.getByTestId("tab-history").click();
  await expect(
    page.getByTestId("snapshot-rollback-mobile").first(),
  ).toBeDisabled();
});

test("откат в открытом снимке отключён на истории", async ({ page }) => {
  await seedHistory(page);
  await openHistory(page);
  await expect(page.getByTestId("history-table")).toBeVisible();
  await expect(page.getByTestId("snapshot-rollback").first()).toHaveAttribute(
    "data-variant",
    "outline",
  );
  await visibleOpen(page).first().click();
  await expect(page.getByTestId("snapshot-banner")).toBeVisible();
  await page.getByTestId("tab-history").click();
  const rollback = page.getByTestId("snapshot-rollback").first();
  await expect(rollback).toBeDisabled();
  const group = rollback.locator("xpath=ancestor::*[@role='group'][1]");
  await expect(group).toHaveAttribute("aria-label", "Откатить");
  await group.focus();
  await expect(page.getByRole("tooltip")).toContainText(
    "Недоступно: открыт старый снимок, только чтение",
  );
});

test("уход с вкладки истории снимает таймер, возврат пересчитывает подпись", async ({
  page,
}) => {
  await page.clock.install();
  await seedHistory(page);
  await openHistory(page);
  await expect(page.getByTestId("snapshot-relative").first()).toHaveText(
    "только что",
  );
  await page.getByTestId("tab-records").click();
  await page.clock.fastForward("01:00");
  await openHistory(page);
  await expect(page.getByTestId("snapshot-relative").first()).not.toHaveText(
    "только что",
  );
});

test("обрыв списка снимков показывает ошибку истории", async ({ page }) => {
  const name = await seedHistory(page);
  await openHistory(page);
  await expect(page.getByTestId("history-table")).toBeVisible();
  await page.getByTestId("tab-records").click();
  await page.route(snapshotsGet(name), (route) => route.abort());
  await page.getByTestId("tab-history").click();
  await expect(page.getByTestId("history-error")).toBeVisible();
});

test("старый вид истории, toLocaleString и полный id не проходят", async ({
  page,
}) => {
  const name = await seedHistory(page);
  const snapshots = await listSnapshots(name);
  const current = snapshots.find((item) => item.is_current) ?? snapshots[0];
  await openHistory(page);
  await expect(page.getByTestId("history-table")).toBeVisible();
  await expect(page.getByTestId("history-table")).not.toContainText(
    current.snapshot_id,
  );
  await expect(page.getByTestId("snapshot-id").first()).not.toContainText("…");
  const locale = new Date(current.timestamp).toLocaleString("ru-RU");
  if (locale !== formatBusinessMoment(current.timestamp, ZONE)) {
    await expect(page.getByTestId("history-table")).not.toContainText(locale);
  }
  await expect(page.getByRole("columnheader", { name: "Снимок" })).toHaveCount(
    0,
  );
  await expect(page.getByRole("columnheader", { name: "Что" })).toHaveCount(0);
});

test("успех копирования без статуса и проглоченный отказ не проходят", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await seedHistory(page);
  await openHistory(page);
  await expect(page.getByTestId("snapshot-copy-status")).toHaveAttribute(
    "aria-live",
    "polite",
  );
  await page.getByTestId("snapshot-copy").first().click();
  await expect(page.getByTestId("snapshot-copy-status")).toHaveText(COPY_OK);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.length).toBeGreaterThan(6);
});

test("активный откат в снимке и старый диалог не проходят", async ({
  page,
}) => {
  await seedHistory(page);
  await openHistory(page);
  await page.getByTestId("snapshot-rollback").first().click();
  await expect(page.getByRole("alertdialog")).not.toContainText(
    "Откатить к этому снимку?",
  );
  await expect(page.getByTestId("confirm-accept")).not.toHaveText(
    "Подтвердить",
  );
  await confirmAction(page, false);
  await visibleOpen(page).first().click();
  await page.getByTestId("tab-history").click();
  await expect(page.getByTestId("snapshot-rollback").first()).toBeDisabled();
});

test("история проходит axe в обеих темах на 1440, 768, 767 и 390", async ({
  page,
}) => {
  await seedHistory(page);
  await openHistory(page);
  for (const theme of ["ops", "dark"] as const) {
    await chooseTheme(page, theme);
    if (theme === "dark") {
      await expect(page.locator("html")).toHaveClass(/dark/);
    } else {
      await expect(page.locator("html")).not.toHaveClass(/dark/);
    }
    for (const size of [
      { width: 1440, height: 900 },
      { width: 768, height: 900 },
      { width: 767, height: 844 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(size);
      await expect(visibleCopy(page).first()).toBeVisible();
      await expectNoCriticalAxe(page);
      await visibleRollback(page).first().click();
      await expect(page.getByRole("alertdialog")).toBeVisible();
      await expectNoCriticalAxe(page);
      await confirmAction(page, false);
    }
  }
});
