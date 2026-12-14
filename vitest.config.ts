import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: ["packages/*", "scripts"],
    // Gera uma vez por rodada a simulação da semente 42 que vários arquivos usam (packages/synth/src/testing.ts).
    globalSetup: ["packages/synth/src/testing.global.ts"],
  },
});
