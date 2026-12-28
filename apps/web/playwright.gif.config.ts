import { defineConfig } from "@playwright/test";
import base from "./playwright.config.ts";

/**
 * O GIF do roteiro de 3 minutos do README: a mesma aplicação e o mesmo banco do E2E. Rode com `npm run gif:roteiro`
 * na raiz, que compila, grava os quadros da tela pelo próprio Chromium e converte para `docs/img/roteiro.gif`
 * (precisa do `ffmpeg` no PATH; o vídeo do Playwright não é usado, para não depender do ffmpeg dele).
 */
const TAMANHO = { width: 1280, height: 800 };

export default defineConfig({
  ...base,
  testDir: "e2e/gif",
  testMatch: "**/*.gif.ts",
  outputDir: "test-results/gif",
  reporter: "list",
  timeout: 300_000,
  use: {
    ...base.use,
    viewport: TAMANHO,
    deviceScaleFactor: 1,
    colorScheme: "light",
  },
  projects: [{ name: "gif" }],
});
