import { spawnSync } from "node:child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const frontendRoot = path.resolve(import.meta.dirname, "../../..");
const srcRoot = path.join(frontendRoot, "src");

const INDEX_GZIP_LIMIT = 99341;
const WORKSPACE_GZIP_LIMIT = 127743;
const BOUNDARIES_VERSION = "7.4.5";
const LAYERS = ["app", "pages", "widgets", "features", "entities", "shared"];

const probeFiles: string[] = [];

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
    if (/\.(ts|tsx)$/.test(entry.name)) {
      files.push(fullPath);
    }
  }
  return files;
}

function relativeSource(filePath: string) {
  return path.relative(srcRoot, filePath).split(path.sep).join("/");
}

function localImportSpecifiers(source: string) {
  const specifiers: string[] = [];
  const patterns = [
    /(?:import|export)\s+(?:type\s+)?(?:[^"'`;]+?\s+from\s+)?["']([^"']+)["']/g,
    /import\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      specifiers.push(match[1]);
    }
  }
  return specifiers;
}

function isRelativeSpecifier(specifier: string) {
  return specifier.startsWith("./") || specifier.startsWith("../");
}

function isAssetSpecifier(specifier: string) {
  return /\.(css|svg|png|jpg|jpeg|webp|gif|woff2?)$/.test(specifier);
}

function writeProbe(relativePath: string, contents: string) {
  const fullPath = path.join(frontendRoot, relativePath);
  writeFileSync(fullPath, contents);
  probeFiles.push(fullPath);
  return relativePath;
}

function lintFile(relativePath: string) {
  return spawnSync("npx", ["eslint", relativePath], {
    cwd: frontendRoot,
    encoding: "utf8",
  });
}

afterEach(() => {
  while (probeFiles.length > 0) {
    const filePath = probeFiles.pop();
    if (filePath && existsSync(filePath)) {
      unlinkSync(filePath);
    }
  }
});

describe("шаг 2: границы слоёв", () => {
  it("держит emptyField в entities и снимает экспорт со страницы", () => {
    const entityPath = path.join(
      frontendRoot,
      "src/entities/dictionary/model/emptyField.ts",
    );
    expect(existsSync(entityPath)).toBe(true);
    const entity = readFileSync(entityPath, "utf8");
    expect(entity).toContain("export const emptyField");
    expect(entity).toMatch(/@\/shared\/api\/types/);

    const workspace = readFrontend("src/pages/workspace/WorkspacePage.tsx");
    expect(workspace).not.toMatch(/export const emptyField/);
    expect(workspace).not.toMatch(/export \{[^}]*emptyField/);
  });

  it("берёт emptyField в схеме из entities, без импорта pages", () => {
    const createForm = readFrontend(
      "src/features/schema/CreateDictionaryForm.tsx",
    );
    const schemaEditor = readFrontend("src/features/schema/SchemaEditor.tsx");
    expect(createForm).toMatch(
      /from ["']@\/entities\/dictionary\/model\/emptyField["']/,
    );
    expect(schemaEditor).toMatch(
      /from ["']@\/entities\/dictionary\/model\/emptyField["']/,
    );
    expect(createForm).not.toMatch(/pages\/WorkspacePage/);
    expect(schemaEditor).not.toMatch(/pages\/WorkspacePage/);
  });

  it("не оставляет импортов pages внутри features", () => {
    const offenders: string[] = [];
    for (const filePath of walkSourceFiles(path.join(srcRoot, "features"))) {
      const source = readFileSync(filePath, "utf8");
      for (const specifier of localImportSpecifiers(source)) {
        if (
          specifier.includes("/pages/") ||
          specifier.includes("pages/WorkspacePage") ||
          specifier.startsWith("@/pages")
        ) {
          offenders.push(`${relativeSource(filePath)} → ${specifier}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("переводит локальные импорты src на алиас @/", () => {
    const leftovers: string[] = [];
    for (const filePath of walkSourceFiles(srcRoot)) {
      const source = readFileSync(filePath, "utf8");
      for (const specifier of localImportSpecifiers(source)) {
        if (isRelativeSpecifier(specifier) && !isAssetSpecifier(specifier)) {
          leftovers.push(`${relativeSource(filePath)} → ${specifier}`);
        }
      }
    }
    expect(leftovers).toEqual([]);
  });

  it("закрепляет eslint-plugin-boundaries 7.4.5 без диапазона", () => {
    const pkg = readJson("package.json");
    const installed = { ...pkg.dependencies, ...pkg.devDependencies };
    expect(installed["eslint-plugin-boundaries"]).toBe(BOUNDARIES_VERSION);
  });

  it("включает слои FSD и default disallow в ESLint", () => {
    const eslint = readFrontend("eslint.config.js");
    expect(eslint).toMatch(/eslint-plugin-boundaries/);
    for (const layer of LAYERS) {
      expect(eslint).toContain(layer);
    }
    expect(eslint).toMatch(/default:\s*["']disallow["']/);
  });

  it("роняет lint на импорте pages из features", () => {
    const probe = writeProbe(
      "src/features/schema/step2-pages-probe.tsx",
      [
        'import { WorkspacePage } from "@/pages/workspace/WorkspacePage";',
        "",
        "export function Step2PagesProbe() {",
        "  return WorkspacePage.name;",
        "}",
        "",
      ].join("\n"),
    );
    const lint = lintFile(probe);
    const output = `${lint.stdout}\n${lint.stderr}`;
    expect(lint.status, output).not.toBe(0);
    expect(output).toMatch(/boundaries|pages|features/i);
  });

  it("роняет lint на импорте слоя вверх из shared", () => {
    const probe = writeProbe(
      "src/shared/ui/step2-upward-probe.tsx",
      [
        'import { CatalogNav } from "@/features/catalog/CatalogNav";',
        "",
        "export function Step2UpwardProbe() {",
        "  return CatalogNav.name;",
        "}",
        "",
      ].join("\n"),
    );
    const lint = lintFile(probe);
    const output = `${lint.stdout}\n${lint.stderr}`;
    expect(lint.status, output).not.toBe(0);
    expect(output).toMatch(/boundaries|shared|features/i);
  });

  it("оставляет импорт соседней фичи до шага 10", () => {
    const probe = writeProbe(
      "src/features/schema/step2-same-layer-probe.tsx",
      [
        'import { RecordsPanel } from "@/features/records/RecordsPanel";',
        "",
        "export function Step2SameLayerProbe() {",
        "  return RecordsPanel.name;",
        "}",
        "",
      ].join("\n"),
    );
    const lint = lintFile(probe);
    const output = `${lint.stdout}\n${lint.stderr}`;
    expect(lint.status, output).toBe(0);
  });

  it("переименовывает field-combobox в combobox и сохраняет dict-schema", () => {
    expect(
      existsSync(path.join(frontendRoot, "src/shared/ui/field-combobox.tsx")),
    ).toBe(false);
    expect(
      existsSync(path.join(frontendRoot, "src/shared/ui/combobox.tsx")),
    ).toBe(true);

    const combobox = readFrontend("src/shared/ui/combobox.tsx");
    expect(combobox).toContain("export function FieldCombobox");
    expect(combobox).toMatch(/from ["']@\/shared\/ui\/command["']/);

    const createForm = readFrontend(
      "src/features/schema/CreateDictionaryForm.tsx",
    );
    expect(createForm).toMatch(/from ["']@\/shared\/ui\/combobox["']/);
    expect(createForm).not.toMatch(/field-combobox/);
    expect(createForm).toContain('testId="dict-schema"');

    expect(
      existsSync(path.join(frontendRoot, "src/shared/ui/command.tsx")),
    ).toBe(true);
  });

  it("держит потолки бандла index 99341 и WorkspacePage 127743", () => {
    const script = readFrontend("scripts/check-bundle.mjs");
    expect(script).toContain(String(INDEX_GZIP_LIMIT));
    expect(script).toContain(String(WORKSPACE_GZIP_LIMIT));
    expect(script).not.toMatch(/zlib\.gzip/);
    expect(script).not.toMatch(/gzipSync/);
  });
});
