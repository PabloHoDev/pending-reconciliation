import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { decidirConexao, type Ambiente } from "./ambiente.ts";
import * as schema from "./schema/index.ts";

export { ConexaoRecusada, decidirConexao, type Conexao } from "./ambiente.ts";

export const PASTA_MIGRATIONS = fileURLToPath(new URL("../drizzle", import.meta.url));

/** Banco local padrão (ADR-0002): `.pglite/` na raiz do repositório, fora do Git. */
export const PASTA_PGLITE_PADRAO = fileURLToPath(new URL("../../../.pglite", import.meta.url));

export interface ConexaoPGlite {
  db: ReturnType<typeof drizzle<typeof schema>>;
  client: PGlite;
  fechar: () => Promise<void>;
}

/**
 * Abre um Postgres embutido (PGlite) e aplica as migrations pendentes.
 * Sem `pasta`, o banco fica só em memória (testes).
 */
export async function abrirPGlite(pasta?: string): Promise<ConexaoPGlite> {
  const client = pasta === undefined ? new PGlite() : new PGlite(pasta);
  const db = drizzle({ client, schema });
  await migrate(db, { migrationsFolder: PASTA_MIGRATIONS });
  return { db, client, fechar: () => client.close() };
}

/**
 * Abre o banco do ambiente atual, decidido por `decidirConexao` (ADR-0002). É a porta de entrada de todo
 * script que mexe em banco: ela recusa a URL de produção fora de produção antes de qualquer conexão.
 */
export async function abrirBanco(env: Ambiente = process.env): Promise<ConexaoPGlite> {
  const conexao = decidirConexao(env);
  if (conexao.tipo === "pglite") return abrirPGlite(conexao.pasta ?? PASTA_PGLITE_PADRAO);
  // O driver do Postgres remoto (Neon) entra com o deploy, na Etapa 7 (#10).
  throw new Error(
    `Conexão com Postgres remoto (${conexao.ambiente}, ${conexao.host}) ainda não implementada: chega na Etapa 7.`,
  );
}
