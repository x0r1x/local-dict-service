import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const frontendRoot = path.resolve(import.meta.dirname, "../../..");
const srcRoot = path.join(frontendRoot, "src");
const INDEX_GZIP_LIMIT = 99341;
const WORKSPACE_GZIP_LIMIT = 127743;
const QUERY_VERSION = "5.109.0";

function readFrontend(relativePath: string) {
  return readFileSync(path.join(frontendRoot, relativePath), "utf8");
}

function readJson(relativePath: string) {
  return JSON.parse(readFrontend(relativePath)) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
}

function walkSourceFiles(directory: string): string[] {
  const entries = readdirSync(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkSourceFiles(fullPath));
      continue;
    }
    if (
      /\.(ts|tsx)$/.test(entry.name) &&
      !/\.test\.(ts|tsx)$/.test(entry.name)
    ) {
      files.push(fullPath);
    }
  }
  return files;
}

function sourceFiles(): { relative: string; source: string }[] {
  return walkSourceFiles(srcRoot).map((filePath) => ({
    relative: path.relative(srcRoot, filePath).split(path.sep).join("/"),
    source: readFileSync(filePath, "utf8"),
  }));
}

describe("шаг 7: TanStack Query и ETag", () => {
  it("закрепляет @tanstack/react-query 5.109.0 без диапазона", () => {
    const pkg = readJson("package.json");
    const version =
      pkg.dependencies?.["@tanstack/react-query"] ??
      pkg.devDependencies?.["@tanstack/react-query"];
    expect(version).toBe(QUERY_VERSION);
  });

  it("создаёт providers.tsx, queryKeys.ts и api сущностей dictionary, record, snapshot", () => {
    expect(existsSync(path.join(frontendRoot, "src/app/providers.tsx"))).toBe(
      true,
    );
    expect(
      existsSync(path.join(frontendRoot, "src/shared/api/queryKeys.ts")),
    ).toBe(true);
    expect(
      existsSync(path.join(frontendRoot, "src/entities/dictionary/api")),
    ).toBe(true);
    expect(existsSync(path.join(frontendRoot, "src/entities/record/api"))).toBe(
      true,
    );
    expect(
      existsSync(path.join(frontendRoot, "src/entities/snapshot/api")),
    ).toBe(true);
  });

  it("оборачивает приложение QueryClientProvider из app/providers.tsx", () => {
    const providers = readFrontend("src/app/providers.tsx");
    expect(providers).toMatch(/QueryClientProvider/);
    const app = readFrontend("src/app/App.tsx");
    const main = readFrontend("src/app/main.tsx");
    expect(`${app}\n${main}`).toMatch(/providers/);
  });

  it("экспортирует фабрику queryKeys и RecordsParams из shared/api/queryKeys.ts", () => {
    const source = readFrontend("src/shared/api/queryKeys.ts");
    expect(source).toMatch(/export type RecordsParams/);
    expect(source).toMatch(/export const queryKeys/);
    expect(source).toMatch(/dictionaries:\s*\(\)\s*=>\s*\["dictionaries"\]/);
    expect(source).toMatch(/dictionary:\s*\(name:\s*string\)/);
    expect(source).toMatch(
      /records:\s*\(name:\s*string,\s*params:\s*RecordsParams\)/,
    );
    expect(source).toMatch(/snapshots:\s*\(name:\s*string\)/);
    expect(source).toMatch(
      /recordHistory:\s*\(name:\s*string,\s*key:\s*string\)/,
    );
    expect(source).toMatch(/schemas:\s*\(\)\s*=>\s*\["schemas"\]/);
    expect(source).not.toMatch(/URLSearchParams/);
  });

  it("держит etag в данных запроса dictionary и не хранит Map в клиенте", () => {
    const etag = readFrontend("src/shared/api/etag.ts");
    const client = readFrontend("src/shared/api/client.ts");
    expect(etag).toMatch(/export function ifMatchFor/);
    expect(etag).not.toMatch(/new Map/);
    expect(etag).not.toMatch(/rememberEtag/);
    expect(etag).not.toMatch(/currentEtag/);
    expect(client).not.toMatch(/rememberEtag|currentEtag|new Map/);
    expect(client).toMatch(/ifMatchFor/);
    const dictionaryApiDir = path.join(
      frontendRoot,
      "src/entities/dictionary/api",
    );
    const dictionaryApi = existsSync(dictionaryApiDir)
      ? walkSourceFiles(dictionaryApiDir)
          .map((filePath) => readFileSync(filePath, "utf8"))
          .join("\n")
      : "";
    const combined = `${client}\n${dictionaryApi}`;
    expect(combined).toMatch(/etag/);
    expect(combined).toMatch(/ETag/);
  });

  it("выбирает If-Match только через ifMatchFor", () => {
    const leftovers: string[] = [];
    for (const file of sourceFiles()) {
      if (file.relative === "shared/api/etag.ts") continue;
      if (
        /["']If-Match["']/.test(file.source) &&
        !/ifMatchFor/.test(file.source)
      ) {
        leftovers.push(file.relative);
      }
    }
    expect(leftovers).toEqual([]);
    const client = readFrontend("src/shared/api/client.ts");
    expect(client).not.toMatch(/matchHeaders/);
  });

  it("не оставляет useEffect для загрузки данных и снимает loadSeq", () => {
    const workspace = readFrontend("src/pages/workspace/WorkspacePage.tsx");
    const records = readFrontend("src/features/records/RecordsPanel.tsx");
    const history = readFrontend("src/features/history/HistoryPanel.tsx");
    const detail = readFrontend("src/features/dictionary/DictionaryDetail.tsx");
    const createForm = readFrontend(
      "src/features/schema/CreateDictionaryForm.tsx",
    );
    expect(records).not.toMatch(/loadSeq/);
    expect(workspace).not.toMatch(/api\.listDictionaries/);
    expect(records).not.toMatch(/api\.listRecords/);
    expect(records).not.toMatch(/api\.getDictionary/);
    expect(history).not.toMatch(/api\.listSnapshots/);
    expect(detail).not.toMatch(/api\.listSnapshots/);
    expect(createForm).not.toMatch(/api\.listSchemas/);
    expect(
      `${workspace}\n${records}\n${history}\n${detail}\n${createForm}`,
    ).toMatch(/useQuery/);
  });

  it("ставит staleTime 60_000 и refetchOnWindowFocus false у запроса справочника", () => {
    const files = sourceFiles()
      .map((file) => file.source)
      .join("\n");
    expect(files).toMatch(/staleTime:\s*60_000/);
    expect(files).toMatch(/refetchOnWindowFocus:\s*false/);
    expect(files).toMatch(/queryKeys\.dictionary/);
  });

  it("ставит placeholderData keepPreviousData у списка записей и не кладёт URLSearchParams в ключ", () => {
    const files = sourceFiles()
      .map((file) => file.source)
      .join("\n");
    expect(files).toMatch(/keepPreviousData/);
    expect(files).toMatch(/placeholderData/);
    expect(files).toMatch(/queryKeys\.records/);
    expect(files).not.toMatch(/queryKey:\s*\[[^\]]*URLSearchParams/);
    expect(files).not.toMatch(/queryKeys\.records\([^)]*URLSearchParams/);
  });

  it("фиксирует ETag в момент начала действия и передаёт контекст в ifMatchFor", () => {
    const records = readFrontend("src/features/records/RecordsPanel.tsx");
    const detail = readFrontend("src/features/dictionary/DictionaryDetail.tsx");
    const history = readFrontend("src/features/history/HistoryPanel.tsx");
    const importPanel = readFrontend("src/features/import/ImportPanel.tsx");
    const combined = `${records}\n${detail}\n${history}\n${importPanel}`;
    expect(combined).toMatch(/ifMatchFor|etag/);
    expect(records).toMatch(/insertRecord|updateRecord/);
    expect(records).toMatch(/deleteRecord/);
    expect(detail).toMatch(/updateSchema/);
    expect(detail).toMatch(/deleteDictionary/);
    expect(importPanel).toMatch(/commitImport/);
    expect(history).toMatch(/rollback/);
  });

  it("после мутации ждёт invalidateQueries справочника и записей", () => {
    const files = sourceFiles()
      .map((file) => file.source)
      .join("\n");
    expect(files).toMatch(/invalidateQueries/);
    expect(files).toMatch(/queryKeys\.dictionary/);
    expect(files).toMatch(/\["records"/);
    expect(files).toMatch(/onSuccess:\s*async/);
  });

  it("запрещает оптимистичные обновления Query", () => {
    const leftovers: string[] = [];
    for (const file of sourceFiles()) {
      if (/\bonMutate\b/.test(file.source)) leftovers.push(file.relative);
    }
    expect(leftovers).toEqual([]);
  });

  it("кладёт TanStack Query в общий vendor-чанк, не в WorkspacePage", () => {
    const vite = readFrontend("vite.config.ts");
    expect(vite).toMatch(/manualChunks|vendor/);
    expect(vite).toMatch(/@tanstack\/react-query|tanstack/);
  });

  it("сохраняет тексты экрана, field-qty-error и сообщения 412 и If-Match", () => {
    const records = readFrontend("src/features/records/RecordsPanel.tsx");
    const panel = readFrontend("src/features/records/RecordPanel.tsx");
    const recordsE2e = readFrontend("e2e/records.spec.ts");
    const panelE2e = readFrontend("e2e/record-panel.spec.ts");
    expect(panel).toContain("data-testid={`field-${field.name}-error`}");
    expect(records).toContain("Запись сохранена");
    expect(recordsE2e).toContain(
      "Данные устарели: справочник уже изменён. Обновите страницу и повторите действие.",
    );
    expect(panelE2e).toContain(
      "Требуется заголовок If-Match с ETag текущего снимка",
    );
  });

  it("держит потолки бандла index 99341 и WorkspacePage 127743", () => {
    const script = readFrontend("scripts/check-bundle.mjs");
    expect(script).toContain(String(INDEX_GZIP_LIMIT));
    expect(script).toContain(String(WORKSPACE_GZIP_LIMIT));
    expect(script).not.toMatch(/INDEX_GZIP_LIMIT = (?!99341)\d+/);
    expect(script).not.toMatch(/WORKSPACE_GZIP_LIMIT = (?!127743)\d+/);
  });

  it("исключает **/*-probe.tsx из tsconfig", () => {
    const tsconfig = readFrontend("tsconfig.json");
    expect(tsconfig).toContain("**/*-probe.tsx");
  });
});
