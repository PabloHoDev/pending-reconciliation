import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestProject } from "vitest/node";
import { gravarSimulacaoDeReferencia } from "./testing.ts";

/**
 * `globalSetup` da suíte: gera a simulação de referência uma vez por rodada, numa pasta temporária apagada no fim
 * (`testing.ts`). No modo watch não gera nada: o gerador pode mudar entre uma rodada e outra, e cada teste calcula a
 * simulação na hora, sem risco de ler uma pasta velha.
 */
export default function setup(project: TestProject): (() => void) | undefined {
  if (project.vitest.config.watch) {
    project.provide("simulacaoDeReferencia", null);
    return undefined;
  }
  const pasta = mkdtempSync(join(tmpdir(), "orvalia-referencia-"));
  gravarSimulacaoDeReferencia(pasta);
  project.provide("simulacaoDeReferencia", pasta);
  return () => rmSync(pasta, { recursive: true, force: true });
}
