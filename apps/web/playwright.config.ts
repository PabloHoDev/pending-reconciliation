import { defineConfig, devices } from "@playwright/test";
import {
  CLIENTE_DO_OAUTH,
  DUBLE_DO_GITHUB,
  OPERADOR_DOS_TESTES,
  PORTA_DO_GITHUB,
  SEGREDO_DO_OAUTH,
} from "./e2e/dubles.ts";

/**
 * Testes de ponta a ponta (#136): o roteiro de 3 minutos (`docs/telas.md`, seção 4) e a acessibilidade das telas
 * dele, na aplicação compilada (`next start`) sobre o PGlite semeado (`scripts/e2e-banco.ts`). Rode com
 * `npm run e2e` (compila antes) ou `npm run e2e -w @orvalia/web` com o build já feito.
 *
 * Os arquivos se chamam `*.e2e.ts`, para o Vitest não os pegar.
 */
const PORTA_DO_BANCO = 5434;
const PORTA = 3100;
const URL_BASE = `http://localhost:${PORTA}`;

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.e2e.ts",
  // O roteiro é uma sequência: cada passo depende do anterior, e o banco é um só.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: URL_BASE,
    trace: "off",
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    // Um Chromium já instalado na máquina (ORV_E2E_CHROMIUM), quando a versão dele não é a do pacote.
    ...(process.env.ORV_E2E_CHROMIUM
      ? { launchOptions: { executablePath: process.env.ORV_E2E_CHROMIUM } }
      : {}),
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: `node ../../scripts/e2e-banco.ts --porta ${PORTA_DO_BANCO}`,
      port: PORTA_DO_BANCO,
      // O seed dos 11 dias leva alguns minutos na primeira vez.
      timeout: 600_000,
      reuseExistingServer: false,
      stdout: "pipe",
    },
    {
      // O dublê do GitHub (#179): o login do operador nunca sai da máquina.
      command: `node e2e/github-duble.ts --porta ${PORTA_DO_GITHUB}`,
      url: `${DUBLE_DO_GITHUB}/saude`,
      timeout: 30_000,
      reuseExistingServer: false,
    },
    {
      command: `npx next start -p ${PORTA}`,
      url: URL_BASE,
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        DATABASE_URL: `postgresql://postgres@127.0.0.1:${PORTA_DO_BANCO}/postgres`,
        ORV_AMBIENTE: "local",
        // Segredos só de teste, que valem só para esta rodada.
        SESSION_SECRET: "segredo-da-sessao-dos-testes-de-ponta-a-ponta",
        RATE_LIMIT_SECRET: "segredo-do-limite-dos-testes-de-ponta-a-ponta",
        // O OAuth App do dublê, que só vale com ORV_AMBIENTE=local.
        AUTH_GITHUB_ID: CLIENTE_DO_OAUTH,
        AUTH_GITHUB_SECRET: SEGREDO_DO_OAUTH,
        OPERATOR_GITHUB_ID: String(OPERADOR_DOS_TESTES.id),
        ORV_GITHUB_DUBLE: DUBLE_DO_GITHUB,
      },
    },
  ],
});
