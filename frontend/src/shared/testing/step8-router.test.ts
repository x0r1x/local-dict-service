import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const frontendRoot = path.resolve(import.meta.dirname, "../../..");
const repoRoot = path.resolve(frontendRoot, "..");
const srcRoot = path.join(frontendRoot, "src");
const INDEX_GZIP_LIMIT = 99341;
const WORKSPACE_GZIP_LIMIT = 127743;
const ROUTER_VERSION = "8.5.5";

function readFrontend(relativePath: string) {
  return readFileSync(path.join(frontendRoot, relativePath), "utf8");
}

function readRepo(relativePath: string) {
  return readFileSync(path.join(repoRoot, relativePath), "utf8");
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

describe("шаг 8: пути React Router и раздача SPA", () => {
  it("закрепляет react-router 8.5.5 без диапазона", () => {
    const pkg = readJson("package.json");
    const version =
      pkg.dependencies?.["react-router"] ??
      pkg.devDependencies?.["react-router"];
    expect(version).toBe(ROUTER_VERSION);
  });

  it("создаёт router.tsx и переносит WorkspacePage в pages/workspace", () => {
    expect(existsSync(path.join(frontendRoot, "src/app/router.tsx"))).toBe(
      true,
    );
    expect(
      existsSync(
        path.join(frontendRoot, "src/pages/workspace/WorkspacePage.tsx"),
      ),
    ).toBe(true);
  });

  it("подключает BrowserRouter и вложенные маршруты справочника", () => {
    expect(existsSync(path.join(frontendRoot, "src/app/router.tsx"))).toBe(
      true,
    );
    const router = readFrontend("src/app/router.tsx");
    const app = `${readFrontend("src/app/App.tsx")}\n${readFrontend("src/app/main.tsx")}\n${router}`;
    expect(app).toMatch(/BrowserRouter|RouterProvider|createBrowserRouter/);
    expect(router).toMatch(/path=["']\/["']/);
    expect(router).toMatch(/\/dictionaries\/:schema\/:name/);
    expect(router).toMatch(/path=["']records["']/);
    expect(router).toMatch(/path=["']schema["']/);
    expect(router).toMatch(/path=["']import["']/);
    expect(router).toMatch(/path=["']history["']/);
    expect(router).toMatch(/index/);
  });

  it("переводит index и неизвестную вкладку на records и сохраняет search", () => {
    expect(existsSync(path.join(frontendRoot, "src/app/router.tsx"))).toBe(
      true,
    );
    const router = readFrontend("src/app/router.tsx");
    expect(router).toMatch(/pathname:\s*["']records["']/);
    expect(router).toMatch(/search:\s*location\.search/);
    expect(router).not.toMatch(/<Navigate[^>]*to=["']records["']/);
  });

  it("держит срез таблицы и snapshot в search-параметрах", () => {
    const files = sourceFiles()
      .map((file) => file.source)
      .join("\n");
    expect(files).toMatch(/useSearchParams/);
    for (const key of [
      '"q"',
      '"filter_field"',
      '"filter_value"',
      '"sort"',
      '"dir"',
      '"page"',
      '"as_of_date"',
      '"as_of_dttm"',
      '"snapshot"',
    ]) {
      expect(files).toContain(key);
    }
  });

  it("делает ссылки каталога настоящими href без preventDefault", () => {
    const catalog = sourceFiles()
      .filter(
        (file) =>
          file.relative.includes("catalog") ||
          file.relative.includes("CatalogNav"),
      )
      .map((file) => file.source)
      .join("\n");
    expect(catalog).toMatch(
      /\/dictionaries\/\$\{[^}]*schema[^}]*\}\/\$\{[^}]*name[^}]*\}\/records/,
    );
    expect(catalog).not.toMatch(/href=\{`#\$\{item\.name\}`\}/);
    expect(catalog).not.toMatch(/preventDefault/);
  });

  it("показывает «Справочник не найден» при чужой схеме в пути", () => {
    const files = sourceFiles()
      .map((file) => file.source)
      .join("\n");
    expect(files).toContain("Справочник не найден");
  });

  it("оставляет якоря #main и #field- и не переводит их в пути", () => {
    const header = readFrontend("src/features/shell/AppHeader.tsx");
    const recordPanel = readFrontend("src/features/records/RecordPanel.tsx");
    expect(header).toContain('href="#main"');
    expect(header).toContain('data-testid="skip-to-content"');
    expect(recordPanel).toMatch(/href=\{`#field-\$\{field\}`\}/);
    const router = existsSync(path.join(frontendRoot, "src/app/router.tsx"))
      ? readFrontend("src/app/router.tsx")
      : "";
    expect(router).not.toMatch(/path=["']main["']/);
    expect(router).not.toMatch(/path=["']field-/);
  });

  it("переводит roles.spec.ts с /#products на /", () => {
    const roles = readFrontend("e2e/roles.spec.ts");
    expect(roles).toContain('page.goto("/")');
    expect(roles).not.toContain("/#products");
  });

  it("не маскирует гонку логина retry и sleep в helpers.ts", () => {
    const helpers = readFrontend("e2e/helpers.ts");
    const login = helpers.slice(
      helpers.indexOf("export async function login"),
      helpers.indexOf("export async function chooseOption"),
    );
    expect(login).toContain('await page.goto("/")');
    expect(login).not.toMatch(/retry|retries|sleep|waitForTimeout|setTimeout/);
  });

  it("держит потолки бандла 99341 и 127743", () => {
    const script = readFrontend("scripts/check-bundle.mjs");
    expect(script).toContain(String(INDEX_GZIP_LIMIT));
    expect(script).toContain(String(WORKSPACE_GZIP_LIMIT));
  });

  it("раздаёт UI через app.frontend и не монтирует StaticFiles", () => {
    const main = readRepo("backend/src/dict_service/main.py");
    expect(main).toContain("app.frontend(");
    expect(main).toContain('fallback="index.html"');
    expect(main).toContain("/api/{rest:path}");
    expect(main).toContain("include_in_schema=False");
    expect(main).not.toContain("StaticFiles");
  });
});
