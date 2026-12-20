import { schema } from "@orvalia/db";
import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste, TIMEOUT_BANCO_MS } from "@orvalia/db/testing";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CHAVE_DA_TRAVA_DE_GRAVACAO,
  gravar,
  PAPEL_DO_MOTOR,
  simular,
  travarGravacao,
} from "./execucao.ts";

/**
 * O PGlite tem uma conexão só, e a trava consultiva é reentrante na mesma sessão: duas gravações concorrentes não se
 * reproduzem aqui (ADR-0008). O teste prova o que dá para provar num processo: a trava existe enquanto a transação
 * dura, como `orv_engine`, e a gravação a pega antes de ler o último dia gravado.
 */
let conexao: ConexaoPGlite;

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
}, TIMEOUT_BANCO_MS);

afterAll(async () => {
  await conexao?.fechar();
});

/** Travas consultivas da chave do motor seguradas por esta sessão. Chave `bigint` pequena: `classid` 0, `objsubid` 1. */
async function travasDoMotor(
  executar: (q: ReturnType<typeof sql>) => Promise<{ rows: unknown[] }>,
) {
  const { rows } = await executar(sql`
    select count(*)::int as n from pg_locks
    where locktype = 'advisory' and classid = 0 and objid = ${CHAVE_DA_TRAVA_DE_GRAVACAO} and objsubid = 1
      and granted and pid = pg_backend_pid()`);
  return (rows[0] as { n: number }).n;
}

/** Um Drizzle sobre o mesmo PGlite, que anota cada consulta na ordem em que vai ao banco. */
function bancoComRegistro() {
  const consultas: string[] = [];
  const db = drizzle({
    client: conexao.client,
    schema,
    logger: { logQuery: (consulta) => consultas.push(consulta.replace(/\s+/g, " ")) },
  });
  return { db, consultas };
}

/** Recusado já na leitura do CSV: a trava e a leitura do último dia acontecem antes. */
const QUEBRADO = { arquivo: "EXR_20260105.csv", texto: 'PROTOCOLO;"sem fechar\r\n' };

describe("seção 4: uma gravação por vez (#103)", () => {
  it(
    "a trava vale enquanto a transação dura, como orv_engine, e se solta no COMMIT",
    async () => {
      await conexao.db.transaction(async (tx) => {
        await tx.execute(sql.raw(`set local role ${PAPEL_DO_MOTOR}`));
        expect(await travasDoMotor((q) => tx.execute(q))).toBe(0);
        await travarGravacao(tx);
        expect(await travasDoMotor((q) => tx.execute(q))).toBe(1);
      });
      expect(await travasDoMotor((q) => conexao.db.execute(q))).toBe(0);
    },
    TIMEOUT_BANCO_MS,
  );

  it(
    "a gravação pega a trava antes de ler o último dia gravado",
    async () => {
      const { db, consultas } = bancoComRegistro();
      const r = await gravar(db, { dia: "2026-01-05", ...QUEBRADO });
      expect(r.situacao).toBe("recusada");
      const trava = consultas.findIndex((c) => c.includes("pg_advisory_xact_lock"));
      const leitura = consultas.findIndex((c) =>
        /select dia_negocio::text as dia from audit\.execucoes where modo = 'gravacao'/.test(c),
      );
      expect(trava).toBeGreaterThan(-1);
      expect(leitura).toBeGreaterThan(trava);
      // A trava é da transação da gravação, depois do registro da execução (que é outra transação).
      const registro = consultas.findIndex((c) => c.startsWith('insert into "audit"."execucoes"'));
      expect(trava).toBeGreaterThan(registro);
      expect(await travasDoMotor((q) => conexao.db.execute(q))).toBe(0);
    },
    TIMEOUT_BANCO_MS,
  );

  it(
    "a simulação não pega a trava: não grava na CRP e não espera a gravação",
    async () => {
      const { db, consultas } = bancoComRegistro();
      await simular(db, { dia: "2026-01-05", ...QUEBRADO });
      expect(consultas.some((c) => c.includes("pg_advisory"))).toBe(false);
    },
    TIMEOUT_BANCO_MS,
  );
});
