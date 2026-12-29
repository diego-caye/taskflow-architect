import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  { ignores: ["dist", "node_modules"] },
  js.configs.recommended,
  {
    files: ["**/*.ts"],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: { parserOptions: { projectService: true } },
  },
  {
    files: ["src/http/**/*.ts"],
    // Fastify plugins and hooks must be async even when they have nothing to await.
    rules: { "@typescript-eslint/require-await": "off" },
  },
  {
    files: ["src/domain/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { regex: "^(?!\\./)", message: "The domain layer has no outside dependencies." },
          ],
        },
      ],
    },
  },
  {
    files: ["src/application/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^(?!\\.)",
              message: "The application layer reaches libraries through ports.",
            },
            {
              regex: "/(infrastructure|http)/",
              message: "Dependencies point inwards, towards the domain.",
            },
          ],
        },
      ],
    },
  },
);
