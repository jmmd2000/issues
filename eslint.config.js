import path from "node:path";
import comments from "@eslint-community/eslint-plugin-eslint-comments";
import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import drizzle from "eslint-plugin-drizzle";
import svelte from "eslint-plugin-svelte";
import { defineConfig } from "eslint/config";
import { includeIgnoreFile } from "@eslint/compat";
import globals from "globals";
import ts from "typescript-eslint";

const gitignorePath = path.resolve(import.meta.dirname, ".gitignore");

// The names this repo gives the database and a transaction. The Drizzle rules check calls on these only.
const databaseNames = ["db", "tx"];

export default defineConfig(
  includeIgnoreFile(gitignorePath),
  js.configs.recommended,
  ts.configs.recommended,
  svelte.configs.recommended,
  prettier,
  svelte.configs.prettier,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      // TypeScript already catches undefined variables, and this rule gives false positives on TS types.
      // See https://typescript-eslint.io/troubleshooting/faqs/eslint/#i-get-errors-from-the-no-undef-rule-about-global-variables-not-being-defined-even-though-there-are-no-typescript-errors
      "no-undef": "off",
    },
  },
  {
    // Type-aware linting for everything TypeScript, including Svelte components
    files: ["**/*.ts", "**/*.svelte", "**/*.svelte.ts", "**/*.svelte.js"],
    languageOptions: {
      parserOptions: {
        projectService: true,
        extraFileExtensions: [".svelte"],
        parser: ts.parser,
      },
    },
    rules: {
      // A forgotten await fails silently: the error is lost and the request carries on.
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      // A switch over a union must handle every member, so adding a new one flags every switch to update.
      "@typescript-eslint/switch-exhaustiveness-check": "error",
    },
  },
  {
    rules: {
      // A <button> with no type submits its form, which is rarely what you want.
      "svelte/button-has-type": "error",
      // The Svelte preset turns off prefer-const in components because of $props(); this is the runes-aware version.
      "svelte/prefer-const": "error",
      eqeqeq: "error",
      "no-console": ["error", { allow: ["warn", "error"] }],
      "@typescript-eslint/no-non-null-assertion": "error",
      // Dropping a field with `const { field, ...rest } = value` is the usual way to omit it.
      "@typescript-eslint/no-unused-vars": ["error", { ignoreRestSiblings: true }],
    },
  },
  {
    linterOptions: { reportUnusedDisableDirectives: "error" },
    plugins: { "eslint-comments": comments, drizzle },
    rules: {
      // An eslint-disable comment ends with its reason: `-- why this line is an exception`.
      "eslint-comments/require-description": "error",
      // A delete or update with no where changes every row in the table.
      "drizzle/enforce-delete-with-where": ["error", { drizzleObjectName: databaseNames }],
      "drizzle/enforce-update-with-where": ["error", { drizzleObjectName: databaseNames }],
      // Limits on size and branching. eslint-suppressions.json lists the code that was over a limit when the limit came in.
      complexity: ["error", 15],
      "max-depth": ["error", 3],
      "max-params": ["error", 4],
      "max-lines": ["error", 600],
    },
  },
  {
    // API routes get their data from a function in a service. A type import is fine.
    // The health route is the exception: it pings the database itself.
    files: ["apps/api/src/routes/**"],
    ignores: ["**/*.test.ts", "apps/api/src/routes/health.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              // The database client, the schema and Drizzle itself. Other files in src/db, such as types.ts, are fine.
              regex: String.raw`^(\.\./db(/(index|schema))?|drizzle-orm(/.*)?)$`,
              allowTypeImports: true,
              message: "Routes do not query the database. Move the query into a function in a service and call that.",
            },
          ],
        },
      ],
    },
  },
  {
    // CLI scripts and the server's startup messages print on purpose.
    files: ["apps/api/src/scripts/**/*.ts", "apps/api/src/index.ts", "apps/web/scripts/**/*.mjs"],
    rules: { "no-console": "off" },
  }
);
