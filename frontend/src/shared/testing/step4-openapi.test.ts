import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const frontendRoot = path.resolve(import.meta.dirname, "../../..");
const repoRoot = path.resolve(frontendRoot, "..");
const SCHEMA_RELATIVE = "src/shared/api/generated/schema.d.ts";
const GENERATE_API =
  "openapi-typescript ../docs/openapi.json -o src/shared/api/generated/schema.d.ts";
const OPENAPI_TYPESCRIPT_VERSION = "7.13.0";
const INDEX_GZIP_LIMIT = 99341;
const WORKSPACE_GZIP_LIMIT = 127743;
const EXPORTED_TYPES = [
  "FieldType",
  "FieldSchema",
  "Dictionary",
  "RecordPage",
  "Snapshot",
  "DiffResult",
  "Me",
  "PublicConfig",
  "ImportPreview",
  "ImportValidation",
] as const;
const OPENAPI_SCHEMAS = [
  "DictionaryOut",
  "FieldOut",
  "FieldType",
  "RecordPageOut",
  "SnapshotOut",
  "DiffOut",
  "MeOut",
  "PublicConfigOut",
  "ImportPreviewOut",
  "ImportValidationOut",
] as const;

const tempDirs: string[] = [];

function readFrontend(relativePath: string) {
  return readFileSync(path.join(frontendRoot, relativePath), "utf8");
}

function readRepo(relativePath: string) {
  return readFileSync(path.join(repoRoot, relativePath), "utf8");
}

function readJson(relativePath: string) {
  return JSON.parse(readFrontend(relativePath)) as {
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
}

function frontendJob() {
  const ci = readRepo(".github/workflows/ci.yml");
  return ci.split("frontend:")[1] ?? "";
}

function git(cwd: string, args: string[]) {
  return spawnSync("git", args, { cwd, encoding: "utf8" });
}

function makeTempRepo() {
  const directory = mkdtempSync(path.join(tmpdir(), "step4-openapi-"));
  tempDirs.push(directory);
  expect(git(directory, ["init"]).status).toBe(0);
  expect(
    git(directory, ["config", "user.email", "tester@example.test"]).status,
  ).toBe(0);
  expect(git(directory, ["config", "user.name", "Tester"]).status).toBe(0);
  return directory;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const directory = tempDirs.pop();
    if (directory) {
      rmSync(directory, { recursive: true, force: true });
    }
  }
});

describe("шаг 4: типы из OpenAPI и проверка drift", () => {
  it("закрепляет openapi-typescript 7.13.0 без диапазона", () => {
    const pkg = readJson("package.json");
    const version = pkg.devDependencies?.["openapi-typescript"];
    expect(version, "версия должна быть закреплена точно, без ^").toBe(
      OPENAPI_TYPESCRIPT_VERSION,
    );
    expect(pkg.dependencies?.["openapi-typescript"]).toBeUndefined();
  });

  it("не подключает openapi-fetch и orval", () => {
    const pkg = readJson("package.json");
    const installed = { ...pkg.dependencies, ...pkg.devDependencies };
    expect(installed["openapi-fetch"]).toBeUndefined();
    expect(installed.orval).toBeUndefined();
  });

  it("оставляет TypeScript на линии 5.8", () => {
    const pkg = readJson("package.json");
    const version = pkg.devDependencies?.typescript ?? "";
    expect(version.replace(/^[~^]/, "")).toMatch(/^5\.8\./);
  });

  it("объявляет npm run generate:api по docs/openapi.json", () => {
    const pkg = readJson("package.json");
    expect(pkg.scripts?.["generate:api"]).toBe(GENERATE_API);
  });

  it("кладёт сгенерированный schema.d.ts из текущего docs/openapi.json", () => {
    const schemaPath = path.join(frontendRoot, SCHEMA_RELATIVE);
    expect(existsSync(schemaPath)).toBe(true);
    const schema = readFileSync(schemaPath, "utf8");
    expect(schema).toMatch(/export interface paths/);
    expect(schema).toMatch(/export interface components/);
    for (const name of OPENAPI_SCHEMAS) {
      expect(schema).toContain(name);
    }
    expect(schema).toContain("/api/v1/schemas");
    expect(schema).toContain("qualified_name");
    expect(schema).not.toContain("/api/{rest}");
  });

  it('держит в types.ts только псевдонимы components["schemas"]', () => {
    const types = readFrontend("src/shared/api/types.ts");
    expect(types).toMatch(
      /from ["'](?:@\/shared\/api\/generated\/schema|\.\/generated\/schema)["']/,
    );
    expect(types).toMatch(/components\[["']schemas["']\]/);
    expect(types).not.toMatch(/export interface /);
    expect(types).not.toMatch(/export type FieldType =\s*\|/);
    for (const name of EXPORTED_TYPES) {
      expect(types).toMatch(new RegExp(`export type ${name}\\b`));
    }
  });

  it("проверяет drift в job frontend после npm ci", () => {
    const job = frontendJob();
    const ciAt = job.indexOf("npm ci");
    const generateAt = job.indexOf("npm run generate:api");
    expect(ciAt).toBeGreaterThanOrEqual(0);
    expect(generateAt).toBeGreaterThan(ciAt);
    expect(job).toContain(
      "git diff --exit-code -- src/shared/api/generated/schema.d.ts",
    );
    expect(job).toContain(
      "git status --porcelain -- src/shared/api/generated/schema.d.ts",
    );
  });

  it("повторная генерация не меняет schema.d.ts", () => {
    const schemaPath = path.join(frontendRoot, SCHEMA_RELATIVE);
    expect(existsSync(schemaPath)).toBe(true);
    const before = readFileSync(schemaPath);
    const generated = spawnSync("npm", ["run", "generate:api"], {
      cwd: frontendRoot,
      encoding: "utf8",
    });
    expect(generated.status, generated.stderr || generated.stdout).toBe(0);
    expect(readFileSync(schemaPath).equals(before)).toBe(true);
  });

  it("git diff ловит изменённый schema.d.ts", () => {
    const schemaPath = path.join(frontendRoot, SCHEMA_RELATIVE);
    expect(existsSync(schemaPath)).toBe(true);
    const repo = makeTempRepo();
    const target = path.join(repo, "schema.d.ts");
    writeFileSync(target, readFileSync(schemaPath));
    expect(git(repo, ["add", "schema.d.ts"]).status).toBe(0);
    expect(git(repo, ["commit", "-m", "schema"]).status).toBe(0);
    writeFileSync(target, `${readFileSync(target, "utf8")}\n// drift\n`);
    const diff = git(repo, ["diff", "--exit-code", "--", "schema.d.ts"]);
    expect(diff.status).not.toBe(0);
  });

  it("git status --porcelain ловит незакоммиченный schema.d.ts", () => {
    const job = frontendJob();
    expect(job).toContain(
      "git status --porcelain -- src/shared/api/generated/schema.d.ts",
    );
    const repo = makeTempRepo();
    writeFileSync(
      path.join(repo, "schema.d.ts"),
      "export interface paths {}\n",
    );
    const diff = git(repo, ["diff", "--exit-code", "--", "schema.d.ts"]);
    expect(diff.status).toBe(0);
    const porcelain = git(repo, ["status", "--porcelain", "--", "schema.d.ts"]);
    expect(porcelain.status).toBe(0);
    expect(porcelain.stdout.trim().length).toBeGreaterThan(0);
  });

  it("держит потолки бандла index 99341 и WorkspacePage 127743", () => {
    const script = readFrontend("scripts/check-bundle.mjs");
    expect(script).toContain(String(INDEX_GZIP_LIMIT));
    expect(script).toContain(String(WORKSPACE_GZIP_LIMIT));
  });
});
