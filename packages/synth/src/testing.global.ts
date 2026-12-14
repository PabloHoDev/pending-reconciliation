import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { TestProject } from "vitest/node";

const GERADOR = fileURLToPath(new URL("./scripts/referencia.ts", import.meta.url));

/**
 * `globalSetup` da suíte: começa a gerar a simulação de referência num processo à parte, numa pasta temporária, e
 * segue sem esperar (`testing.ts`). No fim da rodada, para o processo, se ainda estiver rodando, e apaga a pasta.
 *
 * No modo watch não gera nada: o gerador pode mudar entre uma rodada e outra, e cada teste calcula a simulação na
 * hora, sem risco de ler uma pasta velha.
 */
export default function setup(project: TestProject): (() => void) | undefined {
  if (project.vitest.config.watch) {
    project.provide("simulacaoDeReferencia", null);
    return undefined;
  }
  const pasta = mkdtempSync(join(tmpdir(), "orvalia-referencia-"));
  const gerador = spawn(process.execPath, [GERADOR, pasta], { stdio: "inherit" });
  project.provide("simulacaoDeReferencia", pasta);
  return () => {
    if (gerador.exitCode === null) gerador.kill();
    rmSync(pasta, { recursive: true, force: true });
  };
}
