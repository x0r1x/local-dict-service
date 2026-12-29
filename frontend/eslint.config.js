import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    ignores: [
      "dist",
      "e2e",
      "playwright-report",
      "test-results",
      "playwright.config.ts",
    ],
  },
);
