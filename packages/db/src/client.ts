import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzleNodePg } from "drizzle-orm/node-postgres";
import { migrate as migrarNodePg } from "drizzle-orm/node-postgres/migrator";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import pg from "pg";
import { decidirConexao, type Ambiente } from "./ambiente.ts";
import type { BancoDaCrp } from "./banco.ts";
import { abrirPostgres, FalhaDeConexao, semSegredo } from "./postgres.ts";
import * as schema from "./schema/index.ts";

export { ConexaoRecusada, decidirConexao, type Conexao } from "./ambiente.ts";
export type { BancoDaCrp, TransacaoDaCrp } from "./banco.ts";
export { abrirPostgres, FalhaDeConexao } from "./postgres.ts";

export const PASTA_MIGRATIONS = fileURLToPath(new URL("../drizzle", import.meta.url));

/** Banco local padrão (ADR-0002): `.pglite/` na raiz do repositório, fora do Git. */
export const PASTA_PGLITE_PADRAO = fileURLToPath(new URL("../../../.pglite", import.meta.url));

/**
 * O arquivo que o `npm run db:servir` deixa na pasta do PGlite enquanto a serve, com o PID dele. Dois processos
 * com a mesma pasta aberta corrompem o banco: enquanto o servidor estiver vivo, quem quiser o banco conecta nele.
 */
export const ARQUIVO_DO_SERVIDOR = "orv-servidor.pid";

/** Quantas conexões o `npm run db:servir` aceita ao mesmo tempo. */
export const CONEXOES_DO_SERVIDOR_LOCAL = 8;

export class PastaEmUso extends Error {
  override name = "PastaEmUso";
}

export interface ConexaoPGlite {
  db: ReturnType<typeof drizzle<typeof schema>>;
  client: PGlite;
  fechar: () => Promise<void>;
}

/** O banco aberto por `abrirBanco`, qualquer que seja o driver. */
export interface ConexaoDoBanco {
  db: BancoDaCrp;
  fechar: () => Promise<void>;
}

function processoVivo(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM: o processo existe, mas é de outro usuário.
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Recusa abrir a pasta que um `npm run db:servir` vivo está servindo. */
export function conferirPastaLivre(pasta: string): void {
  const arquivo = join(pasta, ARQUIVO_DO_SERVIDOR);
  if (!existsSync(arquivo)) return;
  const pid = Number(readFileSync(arquivo, "utf8").trim());
  if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && processoVivo(pid)) {
    throw new PastaEmUso(
      `O banco local em ${pasta} está sendo servido pelo npm run db:servir (PID ${pid}). Conecte nele com ` +
        "DATABASE_URL=postgresql://postgres@127.0.0.1:5433/postgres e ORV_AMBIENTE=local, ou pare o servidor.",
    );
  }
}

/**
 * Abre um Postgres embutido (PGlite) e aplica as migrations pendentes.
 * Sem `pasta`, o banco fica só em memória (testes).
 */
export async function abrirPGlite(pasta?: string): Promise<ConexaoPGlite> {
  if (pasta !== undefined) conferirPastaLivre(pasta);
  const client = pasta === undefined ? new PGlite() : new PGlite(pasta);
  const db = drizzle({ client, schema });
  await migrate(db, { migrationsFolder: PASTA_MIGRATIONS });
  return { db, client, fechar: () => client.close() };
}

/**
 * Abre o banco do ambiente atual, decidido por `decidirConexao` (ADR-0002). É a porta de entrada de todo
 * script que mexe em banco: ela recusa a URL de produção fora de produção antes de qualquer conexão.
 *
 * O PGlite migra ao abrir. O Postgres de verdade não: quem migra é o `npm run db:migrate` (`migrarBanco`).
 */
export async function abrirBanco(env: Ambiente = process.env): Promise<ConexaoDoBanco> {
  const conexao = decidirConexao(env);
  if (conexao.tipo === "pglite") return abrirPGlite(conexao.pasta ?? PASTA_PGLITE_PADRAO);
  return abrirPostgres(conexao);
}

/**
 * Aplica as migrations no banco do ambiente. No PGlite, abrir já migra. No Postgres, as migrations rodam numa
 * conexão só, a do dono do banco (a `DATABASE_URL` do deploy): os papéis `orv_*` não criam objeto nenhum.
 */
export async function migrarBanco(env: Ambiente = process.env): Promise<void> {
  const conexao = decidirConexao(env);
  if (conexao.tipo === "pglite") {
    const { fechar } = await abrirPGlite(conexao.pasta ?? PASTA_PGLITE_PADRAO);
    await fechar();
    return;
  }
  const cliente = new pg.Client({ connectionString: conexao.url, connectionTimeoutMillis: 15_000 });
  try {
    await cliente.connect();
  } catch (e) {
    const causa = e instanceof Error ? e.message : String(e);
    throw new FalhaDeConexao(
      `Não deu para conectar ao Postgres de ${conexao.ambiente} (${conexao.host}): ${semSegredo(causa, conexao.url)}`,
    );
  }
  try {
    await migrarNodePg(drizzleNodePg({ client: cliente, schema }), {
      migrationsFolder: PASTA_MIGRATIONS,
    });
  } finally {
    await cliente.end();
  }
}
