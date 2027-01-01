import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const frontendRoot = path.resolve(import.meta.dirname, "../../..");
const srcRoot = path.join(frontendRoot, "src");
const INDEX_GZIP_LIMIT = 99341;
const WORKSPACE_GZIP_LIMIT = 127743;

function readFrontend(relativePath: string) {
  return readFileSync(path.join(frontendRoot, relativePath), "utf8");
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

describe("шаг 3: единый HTTP-клиент и ошибки", () => {
  it("создаёт http.ts, etag.ts и apiError.ts в shared/api", () => {
    expect(existsSync(path.join(frontendRoot, "src/shared/api/http.ts"))).toBe(
      true,
    );
    expect(existsSync(path.join(frontendRoot, "src/shared/api/etag.ts"))).toBe(
      true,
    );
    expect(
      existsSync(path.join(frontendRoot, "src/shared/api/apiError.ts")),
    ).toBe(true);
  });

  it("держит errors у ApiError как ApiFieldError[] | null после шага 6", () => {
    const source = readFrontend("src/shared/api/apiError.ts");
    expect(source).toMatch(/errors:\s*ApiFieldError\[\]\s*\|\s*null/);
    expect(source).not.toMatch(/errors:\s*unknown/);
  });

  it("проводит импорт, экспорт, commit и preview через http.ts", () => {
    const client = readFrontend("src/shared/api/client.ts");
    expect(client).toMatch(/from ["']@\/shared\/api\/http["']/);
    expect(client).not.toMatch(/\bfetch\s*\(/);
  });

  it("не оставляет прямого fetch в frontend/src кроме реализации http.ts", () => {
    const leftovers: string[] = [];
    for (const filePath of walkSourceFiles(srcRoot)) {
      const relative = path
        .relative(srcRoot, filePath)
        .split(path.sep)
        .join("/");
      if (relative === "shared/api/http.ts") continue;
      const source = readFileSync(filePath, "utf8");
      if (/\bfetch\s*\(/.test(source)) {
        leftovers.push(relative);
      }
    }
    expect(leftovers).toEqual([]);
  });

  it("проводит /config и /me через клиент и проверяет response.ok у /config", () => {
    const session = readFrontend("src/shared/auth/session.ts");
    expect(session).not.toMatch(/\bfetch\s*\(/);
    expect(session).toMatch(/\/api\/v1\/config/);
    const initAuth = session.slice(
      session.indexOf("export async function initAuth"),
      session.indexOf("export async function getToken"),
    );
    expect(initAuth).toMatch(/\.ok/);
  });

  it("держит потолки бандла index 99341 и WorkspacePage 127743", () => {
    const script = readFrontend("scripts/check-bundle.mjs");
    expect(script).toContain(String(INDEX_GZIP_LIMIT));
    expect(script).toContain(String(WORKSPACE_GZIP_LIMIT));
  });

  it("сохраняет dict-schema и тексты сетевой ошибки без смены 013", () => {
    const createForm = readFrontend(
      "src/features/schema/CreateDictionaryForm.tsx",
    );
    expect(createForm).toContain('testId="dict-schema"');
    expect(
      existsSync(path.join(frontendRoot, "src/shared/ui/combobox.tsx")),
    ).toBe(true);
    const http = readFrontend("src/shared/api/http.ts");
    expect(http).toContain("Сервис недоступен. Повторите попытку позже.");
  });
});
