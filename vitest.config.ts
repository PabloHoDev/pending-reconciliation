import { availableParallelism, totalmem } from "node:os";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Um processo de teste chega a ~1,8 GB no pico (PGlite com o extrato de 40 mil linhas e a simulação da semente 42).
 * Com um processo por núcleo, uma máquina de 8 núcleos e 8 GB fica sem memória, e os testes de banco estouram o
 * tempo sem erro nenhum (#54). Por isso, no máximo um processo a cada 3 GB de memória total (a folga cobre o processo que gera a simulação em segundo plano), e nunca mais que o
 * padrão do Vitest (núcleos menos 1). `--maxWorkers` na linha de comando continua valendo por cima disto.
 */
const MEMORIA_POR_PROCESSO = 3 * 1024 ** 3;
const processos = Math.max(
  1,
  Math.min(availableParallelism() - 1, Math.floor(totalmem() / MEMORIA_POR_PROCESSO)),
);

export default defineConfig({
  test: {
    // `extends: true`: cada projeto herda as opções daqui (processos, tempos limite, globalSetup).
    projects: [
      { extends: true, test: { name: "@orvalia/db", root: "packages/db" } },
      { extends: true, test: { name: "@orvalia/engine", root: "packages/engine" } },
      { extends: true, test: { name: "@orvalia/synth", root: "packages/synth" } },
      { extends: true, test: { name: "scripts", root: "scripts" } },
      {
        extends: true,
        // O alias `@/` é o mesmo do tsconfig da aplicação. O caminho vai com barra normal: com a barra invertida do
        // Windows, o Vite não troca o import (#157).
        resolve: {
          alias: [
            {
              find: /^@\//,
              replacement: fileURLToPath(new URL("apps/web/src/", import.meta.url)).replaceAll(
                "\\",
                "/",
              ),
            },
          ],
        },
        test: { name: "@orvalia/web", root: "apps/web" },
      },
    ],
    maxWorkers: processos,
    // O tempo limite pega teste travado, não mede desempenho: com a máquina ocupada, um teste de CPU que leva 1 s
    // passa dos 5 s padrão sem estar errado. O desempenho é medido à parte (`npm run medir:execucao`).
    testTimeout: 60_000,
    hookTimeout: 120_000,
    // Gera uma vez por rodada a simulação da semente 42 que vários arquivos usam (packages/synth/src/testing.ts).
    globalSetup: ["packages/synth/src/testing.global.ts"],
  },
});
