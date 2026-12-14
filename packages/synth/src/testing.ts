import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { inject } from "vitest";
import {
  ERRO,
  montarSimulacaoDeReferencia,
  PRONTO,
  type SimulacaoDeReferencia,
} from "./referencia.ts";

export {
  DIAS_EM_CACHE,
  INICIO_DE_REFERENCIA,
  SEMENTE_DE_REFERENCIA,
  type SimulacaoDeReferencia,
} from "./referencia.ts";

/**
 * A simulação de referência nos testes (`referencia.ts`).
 *
 * Aquecer o ERP leva ~5 s, e cada dia simulado mais ~0,4 s. Em vez de cada arquivo repetir isso, o `globalSetup`
 * da suíte (`testing.global.ts`) gera a simulação uma vez por rodada, em segundo plano, numa pasta temporária: os
 * testes que não precisam dela começam na hora, e os que precisam esperam a pasta ficar pronta e leem só os dias
 * pedidos. Sem a pasta (modo watch, ou um arquivo rodado fora da suíte), o teste calcula a simulação na hora: o
 * resultado é o mesmo, só mais lento. O `simulacao.test.ts` e o `implantacao.test.ts` conferem que o que vem da
 * pasta é igual ao que o gerador produz.
 */

declare module "vitest" {
  export interface ProvidedContext {
    /** A pasta com a simulação de referência, ou `null` quando cada teste deve calculá-la. */
    simulacaoDeReferencia: string | null;
  }
}

/** Gerar leva ~10 s numa máquina livre; com a máquina disputada pelos outros testes, bem mais. */
const ESPERA_MAXIMA_MS = 240_000;

async function esperarPronta(pasta: string): Promise<void> {
  const limite = performance.now() + ESPERA_MAXIMA_MS;
  while (!existsSync(join(pasta, PRONTO))) {
    if (existsSync(join(pasta, ERRO))) {
      throw new Error(
        `a simulação de referência falhou: ${readFileSync(join(pasta, ERRO), "utf8")}`,
      );
    }
    if (performance.now() > limite) throw new Error("a simulação de referência não ficou pronta");
    await esperar(100);
  }
}

/** Os primeiros `dias` dias da simulação de referência, com a carga inicial, o legado e o mundo. */
export async function simulacaoDeReferencia(dias: number): Promise<SimulacaoDeReferencia> {
  const pasta = inject("simulacaoDeReferencia") ?? null;
  if (pasta !== null) await esperarPronta(pasta);
  return montarSimulacaoDeReferencia(pasta, dias);
}
