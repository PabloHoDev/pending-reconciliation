import { schema, type TransacaoDaCrp } from "@orvalia/db";
import { sql } from "drizzle-orm";
import { z } from "../lib/zod.ts";
import type { BancoDaAplicacao } from "./autorizacao.ts";
import { autorizarOperador, type SessaoDoOperador } from "./operador.ts";

/**
 * Os defeitos programados do ERP (#133, ADR-0014): o operador escolhe um dia útil depois do atual e o defeito do
 * arquivo inteiro (extrato filtrado ou extrato velho). O próximo `synth --advance` daquele dia usa o defeito no lugar
 * do sorteio da semente, e o motor tem que recusar o arquivo.
 *
 * Tudo roda como `orv_operador`, que só lê o calendário e lê, insere e apaga os defeitos. Cada função confere o
 * operador antes de abrir a transação, e o dia passado ou de hoje é recusado: o que já foi exportado não muda.
 */

export const PAPEL_DO_OPERADOR = "orv_operador";

export const DEFEITOS = schema.DEFEITOS_DO_DIA;
export type Defeito = (typeof DEFEITOS)[number];

export const NOMES_DOS_DEFEITOS: Record<Defeito, string> = {
  extrato_filtrado: "Extrato filtrado",
  extrato_velho: "Extrato velho",
};

export interface DefeitoProgramado {
  dia: string;
  defeito: Defeito;
  /** Depois do dia atual: ainda pode ser removido. */
  futuro: boolean;
}

export interface DefeitosDoErp {
  diaAtual: string | null;
  programados: DefeitoProgramado[];
}

export type ResultadoDoDefeito = { ok: true; mensagem: string } | { ok: false; mensagem: string };

const esquemaDoDia = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => {
    const data = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(data.getTime()) && data.toISOString().slice(0, 10) === d;
  });
const esquemaDoPedido = z.object({ dia: esquemaDoDia, defeito: z.enum(DEFEITOS) });

const ehDiaUtil = (dia: string) => {
  const semana = new Date(`${dia}T00:00:00Z`).getUTCDay();
  return semana !== 0 && semana !== 6;
};

async function linhas<T>(tx: TransacaoDaCrp, consulta: ReturnType<typeof sql>): Promise<T[]> {
  const { rows } = await tx.execute(consulta);
  return rows as T[];
}

function comoOperador<T>(
  db: BancoDaAplicacao,
  corpo: (tx: TransacaoDaCrp) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DO_OPERADOR}`));
    return corpo(tx);
  });
}

async function diaAtual(tx: TransacaoDaCrp): Promise<string | null> {
  const [cal] = await linhas<{ dia: string }>(
    tx,
    sql`select dia_negocio_atual::text as dia from erp.calendario`,
  );
  return cal?.dia ?? null;
}

/** Os defeitos dos últimos 30 dias e os que estão programados; só para o operador. */
export async function lerDefeitos(
  db: BancoDaAplicacao,
  sessao: SessaoDoOperador | undefined,
  operadorId: string | undefined,
): Promise<DefeitosDoErp | undefined> {
  if (!autorizarOperador(sessao, operadorId).ok) return undefined;
  return comoOperador(db, async (tx) => {
    const atual = await diaAtual(tx);
    if (atual === null) return { diaAtual: null, programados: [] };
    const programados = await linhas<{ dia: string; defeito: Defeito }>(
      tx,
      sql`select dia::text as dia, defeito from erp.defeitos_programados
          where dia >= ${atual}::date - 30 order by dia desc`,
    );
    return {
      diaAtual: atual,
      programados: programados.map((p) => ({ ...p, futuro: p.dia > atual })),
    };
  });
}

export async function programarDefeito(
  db: BancoDaAplicacao,
  sessao: SessaoDoOperador | undefined,
  operadorId: string | undefined,
  entrada: unknown,
): Promise<ResultadoDoDefeito> {
  const autorizacao = autorizarOperador(sessao, operadorId);
  if (!autorizacao.ok) return autorizacao;
  const pedido = esquemaDoPedido.safeParse(entrada);
  if (!pedido.success) return { ok: false, mensagem: "Escolha um dia e um defeito da lista." };
  const { dia, defeito } = pedido.data;
  if (!ehDiaUtil(dia)) {
    return { ok: false, mensagem: "O ERP só exporta em dia útil: escolha de segunda a sexta." };
  }

  return comoOperador(db, async (tx) => {
    const atual = await diaAtual(tx);
    if (atual === null) return { ok: false, mensagem: "O ERP ainda não foi simulado." };
    if (dia <= atual) {
      return {
        ok: false,
        mensagem: "O extrato desse dia já foi exportado: programe um dia depois do atual.",
      };
    }
    const inseridos = await linhas<{ dia: string }>(
      tx,
      sql`insert into erp.defeitos_programados (dia, defeito) values (${dia}::date, ${defeito})
          on conflict (dia) do nothing returning dia::text as dia`,
    );
    if (inseridos.length === 0) {
      return { ok: false, mensagem: "Esse dia já tem um defeito programado. Remova-o antes." };
    }
    return { ok: true, mensagem: `${NOMES_DOS_DEFEITOS[defeito]} programado.` };
  });
}

export async function removerDefeito(
  db: BancoDaAplicacao,
  sessao: SessaoDoOperador | undefined,
  operadorId: string | undefined,
  entrada: unknown,
): Promise<ResultadoDoDefeito> {
  const autorizacao = autorizarOperador(sessao, operadorId);
  if (!autorizacao.ok) return autorizacao;
  const dia = esquemaDoDia.safeParse(entrada);
  if (!dia.success) return { ok: false, mensagem: "Dia inválido." };

  return comoOperador(db, async (tx) => {
    const apagados = await linhas<{ dia: string }>(
      tx,
      sql`delete from erp.defeitos_programados
          where dia = ${dia.data}::date and dia > (select dia_negocio_atual from erp.calendario)
          returning dia::text as dia`,
    );
    return apagados.length === 0
      ? { ok: false, mensagem: "Não há defeito futuro nesse dia: o que já foi exportado não muda." }
      : { ok: true, mensagem: "Defeito removido." };
  });
}
