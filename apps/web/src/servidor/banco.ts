import { ConexaoRecusada, decidirConexao, type BancoDaCrp } from "@orvalia/db";
import { abrirPostgres, type ConexaoPostgres } from "@orvalia/db/postgres";

/**
 * O banco da aplicação (ADR-0002): sempre pelo driver `pg`, no ar (Neon) e na máquina (o PGlite servido por
 * `npm run db:servir`). A aplicação nunca abre o PGlite direto: o build empacotaria o WASM e caminhos de disco, e o
 * banco local ficaria preso ao processo do `next dev`.
 *
 * Um pool por processo, aberto na primeira consulta e guardado em `globalThis`, para o recarregamento do
 * `next dev` não abrir um pool novo a cada edição de arquivo.
 */

const CHAVE = Symbol.for("orvalia.banco-da-aplicacao");
type Guardado = { [CHAVE]?: { conexao?: Promise<ConexaoPostgres> | undefined } };

/** Decide e abre; separado para os testes passarem o ambiente. */
export async function abrirBancoDaAplicacao(
  env: Readonly<Record<string, string | undefined>>,
): Promise<ConexaoPostgres> {
  const conexao = decidirConexao(env);
  if (conexao.tipo === "pglite") {
    throw new ConexaoRecusada(
      "A aplicação conecta ao banco pelo protocolo do Postgres. Na máquina, rode `npm run db:servir` e defina, no " +
        "apps/web/.env.local, DATABASE_URL=postgresql://postgres@127.0.0.1:5433/postgres e ORV_AMBIENTE=local.",
    );
  }
  return abrirPostgres(conexao);
}

/** O banco da requisição. Uma falha ao abrir não fica guardada: a próxima requisição tenta de novo. */
export async function bancoDaAplicacao(): Promise<BancoDaCrp> {
  const guardado = ((globalThis as Guardado)[CHAVE] ??= {});
  guardado.conexao ??= abrirBancoDaAplicacao(process.env).catch((e: unknown) => {
    guardado.conexao = undefined;
    throw e;
  });
  return (await guardado.conexao).db;
}
