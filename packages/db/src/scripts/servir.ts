/**
 * `npm run db:servir [-- --porta 5433]`: serve o PGlite local (`.pglite/`, ou `PGLITE_DIR`) pelo protocolo do
 * Postgres, em 127.0.0.1, para a aplicação web e os scripts usarem o mesmo driver do ar (ADR-0002):
 *
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5433/postgres
 *   ORV_AMBIENTE=local
 *
 * Aplica as migrations ao abrir. O PGlite tem uma sessão só: o servidor aceita várias conexões (a aplicação e os
 * scripts ao mesmo tempo) e enfileira as consultas, e enquanto uma conexão está numa transação as outras esperam.
 * Enquanto roda, deixa o PID na pasta, e `abrirPGlite` recusa abrir a mesma pasta em outro processo.
 */
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import {
  ARQUIVO_DO_SERVIDOR,
  abrirPGlite,
  CONEXOES_DO_SERVIDOR_LOCAL,
  decidirConexao,
  PASTA_PGLITE_PADRAO,
} from "../client.ts";

const { values } = parseArgs({ options: { porta: { type: "string", default: "5433" } } });
const porta = Number(values.porta);
if (!Number.isInteger(porta) || porta < 1 || porta > 65535) {
  console.error(`Porta inválida: ${values.porta}`);
  process.exit(2);
}

const decidida = decidirConexao(process.env);
if (decidida.tipo !== "pglite") {
  console.error("db:servir serve o PGlite local: rode sem DATABASE_URL.");
  process.exit(2);
}
const pasta = decidida.pasta ?? PASTA_PGLITE_PADRAO;
const conexao = await abrirPGlite(pasta);
const arquivo = join(pasta, ARQUIVO_DO_SERVIDOR);
writeFileSync(arquivo, String(process.pid));

const servidor = new PGLiteSocketServer({
  db: conexao.client,
  host: "127.0.0.1",
  port: porta,
  // Passando do máximo, a conexão é recusada na hora, sem fila: folga para a aplicação e alguns scripts.
  maxConnections: CONEXOES_DO_SERVIDOR_LOCAL,
});
await servidor.start();
console.log(`PGlite de ${pasta} servido em postgresql://postgres@127.0.0.1:${porta}/postgres`);
console.log("Use ORV_AMBIENTE=local. Ctrl+C para parar.");

let parando = false;
async function parar(): Promise<void> {
  if (parando) return;
  parando = true;
  await servidor.stop();
  await conexao.fechar();
  rmSync(arquivo, { force: true });
  process.exit(0);
}
process.on("SIGINT", () => void parar());
process.on("SIGTERM", () => void parar());
