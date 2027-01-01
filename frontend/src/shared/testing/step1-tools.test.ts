import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const frontendRoot = path.resolve(import.meta.dirname, "../../..");
const repoRoot = path.resolve(frontendRoot, "..");

const PINNED = {
  vitest: "5.1.2",
  jsdom: "31.3.0",
  "@testing-library/react": "16.3.3",
  "@testing-library/dom": "10.4.2",
  "@testing-library/jest-dom": "8.0.0",
  "@testing-library/user-event": "14.6.15",
  "eslint-plugin-react-hooks": "7.1.1",
} as const;

const INDEX_GZIP_LIMIT = 99341;
const WORKSPACE_GZIP_LIMIT = 127743;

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

function parsePinnedVersion(value: string | undefined) {
  expect(value, "версия должна быть закреплена точно, без ^").toBeTruthy();
  expect(value).toMatch(/^\d+\.\d+\.\d+$/);
  return value as string;
}

function versionAtLeast(actual: string, minimum: string) {
  const left = actual.split(".").map(Number);
  const right = minimum.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (left[index] > right[index]) return true;
    if (left[index] < right[index]) return false;
  }
  return true;
}

function stripAnsi(text: string) {
  const escape = String.fromCharCode(27);
  return text.replace(new RegExp(`${escape}\\[[0-9;]*m`, "g"), "");
}

function viteGzipBytes(buildOutput: string, chunk: RegExp) {
  const line = stripAnsi(buildOutput)
    .split("\n")
    .find((entry) => chunk.test(entry) && entry.includes("gzip:"));
  expect(line, `в отчёте Vite нет gzip для ${chunk}`).toBeTruthy();
  const match = /gzip:\s+([\d.]+)\s+kB/.exec(line as string);
  expect(match, `не разобран gzip отчёта Vite: ${line}`).toBeTruthy();
  return Math.round(Number(match?.[1]) * 1000);
}

describe("шаг 1: инструменты и бюджет бандла", () => {
  it("объявляет npm run test:unit как vitest run", () => {
    const pkg = readJson("package.json");
    expect(pkg.scripts?.["test:unit"]).toBe("vitest run");
  });

  it("закрепляет Vitest, jsdom, Testing Library и react-hooks без диапазона", () => {
    const pkg = readJson("package.json");
    const installed = { ...pkg.dependencies, ...pkg.devDependencies };
    for (const [name, version] of Object.entries(PINNED)) {
      expect(parsePinnedVersion(installed[name])).toBe(version);
    }
  });

  it("кладёт конфиг Vitest с jsdom, setup и алиасом @", () => {
    expect(existsSync(path.join(frontendRoot, "vitest.config.ts"))).toBe(true);
    const config = readFrontend("vitest.config.ts");
    expect(config).toContain('environment: "jsdom"');
    expect(config).toContain("src/shared/testing/setup.ts");
    expect(config).toMatch(/["']@["']\s*:/);
    expect(
      existsSync(path.join(frontendRoot, "src/shared/testing/setup.ts")),
    ).toBe(true);
    const setup = readFrontend("src/shared/testing/setup.ts");
    expect(setup).toContain("@testing-library/jest-dom/vitest");
  });

  it("включает Vitest в tsconfig", () => {
    const tsconfig = readFrontend("tsconfig.json");
    expect(tsconfig).toMatch(/vitest/);
  });

  it("не включает probe слоёв в программу tsc сборки", () => {
    const sandbox = mkdtempSync(path.join(tmpdir(), "dict-tsc-probe-"));
    try {
      cpSync(path.join(frontendRoot, "src"), path.join(sandbox, "src"), {
        recursive: true,
      });
      cpSync(
        path.join(frontendRoot, "tsconfig.json"),
        path.join(sandbox, "tsconfig.json"),
      );
      cpSync(
        path.join(frontendRoot, "vitest.config.ts"),
        path.join(sandbox, "vitest.config.ts"),
      );
      symlinkSync(
        path.join(frontendRoot, "node_modules"),
        path.join(sandbox, "node_modules"),
      );
      writeFileSync(
        path.join(sandbox, "src/features/schema/step2-pages-probe.tsx"),
        [
          'import { WorkspacePage } from "@/pages/workspace/WorkspacePage";',
          "",
          "export function Step2PagesProbe() {",
          "  return WorkspacePage.name;",
          "}",
          "",
        ].join("\n"),
      );
      const listed = spawnSync(
        path.join(frontendRoot, "node_modules/.bin/tsc"),
        ["--pretty", "false", "--listFilesOnly"],
        { cwd: sandbox, encoding: "utf8" },
      );
      expect(listed.status, listed.stderr || listed.stdout).toBe(0);
      expect(listed.stdout).toContain("src/pages/workspace/WorkspacePage.tsx");
      expect(listed.stdout).not.toContain("step2-pages-probe.tsx");
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it("запускает test:unit и бюджет в job frontend после lint и build", () => {
    const ci = readRepo(".github/workflows/ci.yml");
    const frontendJob = ci.split("frontend:")[1] ?? "";
    expect(frontendJob).toContain("npm run test:unit");
    expect(frontendJob).toContain("node scripts/check-bundle.mjs");
    const lintAt = frontendJob.indexOf("npm run lint");
    const unitAt = frontendJob.indexOf("npm run test:unit");
    const buildAt = frontendJob.indexOf("npm run build");
    const budgetAt = frontendJob.indexOf("node scripts/check-bundle.mjs");
    expect(lintAt).toBeGreaterThanOrEqual(0);
    expect(unitAt).toBeGreaterThan(lintAt);
    expect(buildAt).toBeGreaterThan(unitAt);
    expect(budgetAt).toBeGreaterThan(buildAt);
  });

  it("поднимает Node в CI не ниже 22.22.2", () => {
    const ci = readRepo(".github/workflows/ci.yml");
    const versions = [...ci.matchAll(/node-version:\s*"([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(versions.length).toBeGreaterThan(0);
    for (const version of versions) {
      expect(version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(versionAtLeast(version, "22.22.2")).toBe(true);
    }
  });

  it("поднимает Node в deploy/Dockerfile не ниже 22.22.2", () => {
    const dockerfile = readRepo("deploy/Dockerfile");
    const match = /FROM node:(\d+\.\d+\.\d+)/.exec(dockerfile);
    expect(
      match,
      "образ Node должен быть закреплён полной версией",
    ).toBeTruthy();
    expect(versionAtLeast(match?.[1] as string, "22.22.2")).toBe(true);
  });

  it("включает eslint-plugin-react-hooks и не глушит exhaustive-deps", () => {
    const eslint = readFrontend("eslint.config.js");
    expect(eslint).toMatch(/from ["']eslint-plugin-react-hooks["']/);
    expect(eslint).toMatch(
      /\.configs\.flat\.recommended|\.configs\.recommended|\.configs\[["']recommended-latest["']\]/,
    );
    expect(eslint).not.toMatch(
      /["']react-hooks\/exhaustive-deps["']\s*:\s*["']?(off|0)/,
    );
  });

  it("убирает __dirname из vite.config.ts", () => {
    const vite = readFrontend("vite.config.ts");
    expect(vite).toContain("import.meta.dirname");
    expect(vite).not.toContain("__dirname");
  });

  it("удаляет неиспользуемые clsx и tailwind-merge", () => {
    const pkg = readJson("package.json");
    expect(pkg.dependencies?.clsx).toBeUndefined();
    expect(pkg.dependencies?.["tailwind-merge"]).toBeUndefined();
    expect(pkg.dependencies?.cn).toBeTruthy();
  });

  it("снимает классы theme-ops и theme-dark с корня и сохраняет testid тем", () => {
    const workspace = readFrontend("src/pages/workspace/WorkspacePage.tsx");
    const header = readFrontend("src/features/shell/AppHeader.tsx");
    expect(workspace).not.toMatch(/theme-ops|theme-dark/);
    expect(header).toContain('data-testid="theme-ops"');
    expect(header).toContain('data-testid="theme-dark"');
  });

  it("сохраняет форматтер 017 на вкладке История", () => {
    const history = readFrontend("src/features/history/HistoryPanel.tsx");
    expect(history).toContain("formatBusinessMoment");
    expect(history).toContain("getBusinessTimezone");
    expect(history).not.toContain("toLocaleString");
  });

  it("держит скрипт бюджета на потолках 99341 и 127743 без zlib и без разбора сборки", () => {
    const scriptPath = path.join(frontendRoot, "scripts/check-bundle.mjs");
    expect(existsSync(scriptPath)).toBe(true);
    const script = readFileSync(scriptPath, "utf8");
    expect(script).toContain(String(INDEX_GZIP_LIMIT));
    expect(script).toContain(String(WORKSPACE_GZIP_LIMIT));
    expect(script).not.toMatch(/zlib\.gzip/);
    expect(script).not.toMatch(/gzipSync/);
    expect(script).not.toMatch(/gzip\s+-9/);
    expect(script).not.toMatch(/npm run build/);
  });

  it("считает gzip тем же компрессором, что отчёт Vite, и укладывается в потолок", () => {
    const build = spawnSync("npm", ["run", "build"], {
      cwd: frontendRoot,
      encoding: "utf8",
    });
    expect(build.status, build.stderr || build.stdout).toBe(0);
    const output = `${build.stdout}\n${build.stderr}`;
    expect(output).not.toContain("__dirname");

    const indexBytes = viteGzipBytes(output, /(?:^|\/)index-[^/\s]+\.js/);
    const workspaceBytes = viteGzipBytes(
      output,
      /(?:^|\/)WorkspacePage-[^/\s]+\.js/,
    );

    const budget = spawnSync("node", ["scripts/check-bundle.mjs"], {
      cwd: frontendRoot,
      encoding: "utf8",
    });
    const budgetOutput = `${budget.stdout}\n${budget.stderr}`;
    expect(budgetOutput).toContain(String(indexBytes));
    expect(budgetOutput).toContain(String(workspaceBytes));
    expect(indexBytes).toBeLessThanOrEqual(INDEX_GZIP_LIMIT);
    expect(workspaceBytes).toBeLessThanOrEqual(WORKSPACE_GZIP_LIMIT);
    expect(budget.status, budgetOutput).toBe(0);

    const assets = readdirSync(path.join(frontendRoot, "dist/assets"));
    expect(assets.some((name) => /^index-.*\.js$/.test(name))).toBe(true);
    expect(assets.some((name) => /^WorkspacePage-.*\.js$/.test(name))).toBe(
      true,
    );
  }, 60_000);
});
