import { readdirSync, readFileSync } from "node:fs";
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

describe("шаг 6: разбор ошибок по {field, code, msg}", () => {
  it("принимает ApiError в mapSaveError и не держит regex русского detail", () => {
    const source = readFrontend("src/features/records/recordErrors.ts");
    expect(source).toMatch(
      /export function mapSaveError\(\s*error:\s*ApiError/,
    );
    expect(source).not.toMatch(/const REQUIRED =/);
    expect(source).not.toMatch(/const TYPED =/);
    expect(source).not.toMatch(/const UNIQUE =/);
    expect(source).not.toMatch(/const KEY =/);
    expect(source).toMatch(/errors/);
    expect(source).toMatch(/code/);
  });

  it("держит errors у ApiError как ApiFieldError[] | null", () => {
    const source = readFrontend("src/shared/api/apiError.ts");
    expect(source).toMatch(/errors:\s*ApiFieldError\[\]\s*\|\s*null/);
    expect(source).not.toMatch(/errors:\s*unknown/);
  });

  it("передаёт ApiError в mapSaveError из панели записи", () => {
    const panel = readFrontend("src/features/records/RecordsPanel.tsx");
    const apply = readFrontend("src/features/records/applyServerErrors.ts");
    expect(panel).toMatch(/applyServerErrors\(/);
    expect(apply).toMatch(/mapSaveError\(/);
    expect(panel).not.toMatch(/mapSaveError\(\s*message\s*,/);
    expect(apply).not.toMatch(/mapSaveError\(\s*message\s*,/);
    expect(panel).not.toMatch(/showPanelErrors\(\s*err\.message\s*\)/);
  });

  it("не читает errors.errors в frontend/src", () => {
    const leftovers: string[] = [];
    for (const filePath of walkSourceFiles(srcRoot)) {
      const source = readFileSync(filePath, "utf8");
      if (/errors\.errors/.test(source)) {
        leftovers.push(
          path.relative(srcRoot, filePath).split(path.sep).join("/"),
        );
      }
    }
    expect(leftovers).toEqual([]);
  });

  it("оставляет data-testid field-qty-error у ошибки поля записи", () => {
    const panel = readFrontend("src/features/records/RecordPanel.tsx");
    expect(panel).toContain("data-testid={`field-${field.name}-error`}");
    const records = readFrontend("e2e/records.spec.ts");
    const editQuery = readFrontend("e2e/edit-query.spec.ts");
    expect(records).toContain('getByTestId("field-qty-error")');
    expect(editQuery).toContain('getByTestId("field-qty-error")');
  });

  it("держит потолки бандла index 99341 и WorkspacePage 127743", () => {
    const script = readFrontend("scripts/check-bundle.mjs");
    expect(script).toContain(String(INDEX_GZIP_LIMIT));
    expect(script).toContain(String(WORKSPACE_GZIP_LIMIT));
  });

  it("исключает **/*-probe.tsx из tsconfig", () => {
    const tsconfig = readFrontend("tsconfig.json");
    expect(tsconfig).toContain("**/*-probe.tsx");
  });
});
