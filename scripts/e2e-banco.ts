/**
 * O banco dos testes de ponta a ponta (#136): a semente 42 a partir de 05/01/2026, com 11 dias gravados (o 11º,
 * 19/01, é o pico de novos que o painel marca como anomalia), servida pelo protocolo do Postgres.
 *
 *   node scripts/e2e-banco.ts [--porta 5434]
 *
 * O seed roda uma vez e fica em `.e2e/semente/`. Cada rodada serve uma cópia nova em `.e2e/rodada/`: as edições do
 * roteiro (o DEVOLVIDO das duas equipes) não sobram para a rodada seguinte.
 */
import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { porta: { type: "string", default: "5434" } } });
const raiz = resolve(import.meta.dirname, "..");
const pasta = join(raiz, ".e2e");
const semente = join(pasta, "semente");
const rodada = join(pasta, "rodada");
const pronto = join(semente, ".pronto");

// Nunca o banco de produção: o seed e o servidor rodam no PGlite da pasta, sem DATABASE_URL.
const env: NodeJS.ProcessEnv = { ...process.env, PGLITE_DIR: semente };
delete env.DATABASE_URL;
delete env.ORV_AMBIENTE;

/** Se o seed já terminou: a marca só é escrita depois dele, e lida sem um `existsSync` antes. */
function semeado(): boolean {
  try {
    readFileSync(pronto);
    return true;
  } catch {
    return false;
  }
}

if (!semeado()) {
  rmSync(semente, { recursive: true, force: true });
  mkdirSync(pasta, { recursive: true });
  console.log("e2e: semeando 11 dias da semente 42 (uma vez só)…");
  const seed = spawnSync(
    "npm",
    ["run", "seed", "--", "--start", "2026-01-05", "--days", "11", "--seed", "42"],
    { cwd: raiz, env, stdio: "inherit", shell: process.platform === "win32" },
  );
  if (seed.status !== 0) process.exit(seed.status ?? 1);
  // "wx" não sobrescreve: se outra rodada escreveu a marca no meio tempo, a escrita falha em vez de mentir.
  writeFileSync(pronto, new Date().toISOString(), { flag: "wx" });
}

rmSync(rodada, { recursive: true, force: true });
cpSync(semente, rodada, { recursive: true });

const servidor = spawn("npm", ["run", "db:servir", "--", "--porta", values.porta], {
  cwd: raiz,
  env: { ...env, PGLITE_DIR: rodada },
  stdio: "inherit",
  shell: process.platform === "win32",
});
for (const sinal of ["SIGINT", "SIGTERM"] as const) {
  process.on(sinal, () => servidor.kill(sinal));
}
servidor.on("exit", (codigo) => process.exit(codigo ?? 0));
