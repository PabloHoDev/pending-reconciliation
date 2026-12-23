import js from "@eslint/js";
import nextPlugin from "@next/eslint-plugin-next";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/.next/**",
      "**/coverage/**",
      "**/dist/**",
      "**/drizzle/**",
      // Banco e relatórios dos testes de ponta a ponta (#136).
      "**/.e2e/**",
      "**/playwright-report/**",
      "**/test-results/**",
      // Pasta criada por extensão de editor, fora do Git.
      ".github/modernize/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    },
  },
  {
    // Aplicação web: regras do Next.js (inclusive Core Web Vitals) e dos hooks do React.
    files: ["apps/web/**/*.{ts,tsx}"],
    ...nextPlugin.configs["core-web-vitals"],
    ...reactHooks.configs.flat["recommended-latest"],
    plugins: { ...nextPlugin.configs["core-web-vitals"].plugins, "react-hooks": reactHooks },
    rules: {
      ...nextPlugin.configs["core-web-vitals"].rules,
      ...reactHooks.configs.flat["recommended-latest"].rules,
    },
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    settings: { next: { rootDir: "apps/web/" } },
  },
  {
    // O Zod da web vem de src/lib/zod.ts, que liga o `jitless` antes de qualquer esquema (CSP sem eval, #135).
    files: ["apps/web/**/*.{ts,tsx}"],
    ignores: ["apps/web/src/lib/zod.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "zod", message: 'Importe de "@/lib/zod", que desliga o teste de eval do Zod.' },
          ],
        },
      ],
    },
  },
  {
    // O mundo sintético é reprodutível por semente: nada de sorteio ou relógio fora do gerador.
    files: ["packages/synth/src/**/*.ts"],
    rules: {
      "no-restricted-properties": [
        "error",
        { object: "Math", property: "random", message: "Use criarAleatorio(semente)." },
        {
          object: "Date",
          property: "now",
          message: "O tempo do mundo vem do calendário fictício.",
        },
      ],
    },
  },
  {
    // Em teste, um valor ausente já faz o teste falhar; a asserção não esconde bug.
    files: ["**/*.test.ts"],
    rules: { "@typescript-eslint/no-non-null-assertion": "off" },
  },
);
