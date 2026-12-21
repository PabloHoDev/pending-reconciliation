import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import type { Conexao } from "./ambiente.ts";
import type { BancoDaCrp } from "./banco.ts";
import * as schema from "./schema/index.ts";

/**
 * O Postgres de verdade (ADR-0002): o Neon no ar e, na máquina, o PGlite servido pelo protocolo do Postgres
 * (`npm run db:servir`). Só o driver `pg`, sem PGlite nem caminho de disco, para a aplicação web poder importar.
 */

export type ConexaoPostgresDecidida = Extract<Conexao, { tipo: "postgres" }>;

export interface ConexaoPostgres {
  db: BancoDaCrp;
  fechar: () => Promise<void>;
}

/**
 * Conexões por processo. O servidor local tem uma sessão só do PGlite e enfileira tudo: mais de uma conexão no mesmo
 * processo só espera mais, e ocupa vaga dos outros processos. No ar, poucas, porque cada função serverless tem o
 * próprio pool.
 */
export const CONEXOES_POR_AMBIENTE: Record<ConexaoPostgresDecidida["ambiente"], number> = {
  local: 1,
  preview: 3,
  producao: 3,
};

/** O erro de conexão do driver, sem a URL nem a senha (a URL carrega a senha). */
export class FalhaDeConexao extends Error {
  override name = "FalhaDeConexao";
}

/** Tira da mensagem a URL inteira e a senha dela, que o driver pode repetir num erro. */
export function semSegredo(mensagem: string, url: string): string {
  let limpa = mensagem.split(url).join("[DATABASE_URL]");
  let senha = "";
  try {
    senha = decodeURIComponent(new URL(url).password);
  } catch {
    // URL que não se lê: o decidirConexao já a teria recusado.
  }
  if (senha !== "") limpa = limpa.split(senha).join("***");
  return limpa;
}

/**
 * Abre um pool do `pg` e confere a conexão antes de devolver: um banco fora do ar falha aqui, com o ambiente e o
 * host, e nunca com a URL. Não aplica migrations: no ar, quem migra é o deploy (`npm run db:migrate`).
 */
export async function abrirPostgres(conexao: ConexaoPostgresDecidida): Promise<ConexaoPostgres> {
  const pool = new pg.Pool({
    connectionString: conexao.url,
    max: CONEXOES_POR_AMBIENTE[conexao.ambiente],
    connectionTimeoutMillis: 15_000,
  });
  // Um erro de uma conexão ociosa não pode derrubar o processo; a próxima consulta abre outra.
  pool.on("error", () => undefined);
  try {
    const cliente = await pool.connect();
    cliente.release();
  } catch (e) {
    await pool.end().catch(() => undefined);
    const causa = e instanceof Error ? e.message : String(e);
    throw new FalhaDeConexao(
      `Não deu para conectar ao Postgres de ${conexao.ambiente} (${conexao.host}): ${semSegredo(causa, conexao.url)}`,
    );
  }
  const db: BancoDaCrp = drizzle({ client: pool, schema });
  return { db, fechar: () => pool.end() };
}
