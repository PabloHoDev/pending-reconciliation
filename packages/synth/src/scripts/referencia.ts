/**
 * `node packages/synth/src/scripts/referencia.ts <pasta>`
 *
 * Grava a simulação de referência dos testes na pasta (`referencia.ts`). Quem roda é o `globalSetup` da suíte, num
 * processo à parte, para os outros testes não esperarem. Se falhar, escreve o erro no marcador `ERRO`, que os testes
 * mostram.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ERRO, gravarSimulacaoDeReferencia } from "../referencia.ts";

const pasta = process.argv[2];
if (pasta === undefined) {
  console.error("uso: referencia.ts <pasta>");
  process.exit(1);
}
try {
  gravarSimulacaoDeReferencia(pasta);
} catch (erro) {
  writeFileSync(
    join(pasta, ERRO),
    erro instanceof Error ? (erro.stack ?? erro.message) : String(erro),
  );
  process.exit(1);
}
