import js from "@eslint/js";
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
