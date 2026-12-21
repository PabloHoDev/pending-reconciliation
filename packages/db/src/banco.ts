import type { Assume } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type * as schema from "./schema/index.ts";

/**
 * O resultado de `execute` nos dois drivers do projeto, o PGlite (local e testes) e o `pg` (Postgres de verdade,
 * ADR-0002): os dois devolvem as linhas em `rows`. É só isso que o código lê do resultado cru.
 */
export interface ResultadoComLinhasHKT extends PgQueryResultHKT {
  type: ResultadoComLinhas<Assume<this["row"], Record<string, unknown>>>;
}

export interface ResultadoComLinhas<T> {
  rows: T[];
}

/** O banco da CRP, qualquer que seja o driver: é o tipo que o motor, o gerador e a aplicação recebem. */
export type BancoDaCrp = PgDatabase<ResultadoComLinhasHKT, typeof schema>;

/** A transação de um `BancoDaCrp`. */
export type TransacaoDaCrp = Parameters<Parameters<BancoDaCrp["transaction"]>[0]>[0];
