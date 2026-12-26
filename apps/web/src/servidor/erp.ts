import type { TransacaoDaCrp } from "@orvalia/db";
import { sql } from "drizzle-orm";
import { paraCsv } from "../lib/exportacao.ts";
import type { BancoDaAplicacao } from "./autorizacao.ts";
import type { ContextoDaRequisicao } from "./edicao.ts";
import { chaveDoIp, consumir, SegredoDoLimiteInvalido } from "./limite.ts";
import { PAPEL_DA_SIMULACAO } from "./simulacao.ts";

/**
 * A tela ERP Orvalia (#134): a origem simulada vista de fora, como a CRP a recebe. O motor nunca lê `erp.*` e o login
 * da aplicação também não: o que a tela mostra é o que chegou pela integração, o extrato de cada dia em `raw` (janela
 * de 7 dias) e as execuções que o leram em `audit`.
 *
 * Quem lê `raw` é o `orv_simulacao` (ADR-0013), que já remonta o extrato para simular. Aqui ele entra numa transação
 * só de leitura: a tela não carrega, não abre execução e não apaga nada.
 */

/** Quantos dias de negócio o calendário mostra. */
export const DIAS_DO_CALENDARIO = 15;

export interface DiaDoCalendario {
  dia: string;
  /** A situação da última execução de gravação do dia (`gravada`, `recusada`…). */
  situacao: string;
  linhasDoExtrato: number | null;
  iniciadaEm: string;
  /** O nome do arquivo, quando o extrato ainda está na janela de 7 dias e pode ser baixado. */
  arquivo: string | null;
}

async function linhas<T>(tx: TransacaoDaCrp, consulta: ReturnType<typeof sql>): Promise<T[]> {
  const { rows } = await tx.execute(consulta);
  return rows as T[];
}

/** Exportada para o teste conferir que a escrita é recusada. */
export function comoLeituraDoRaw<T>(
  db: BancoDaAplicacao,
  corpo: (tx: TransacaoDaCrp) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql.raw("set transaction read only"));
    await tx.execute(sql.raw(`set local role ${PAPEL_DA_SIMULACAO}`));
    return corpo(tx);
  });
}

/** Os últimos dias de negócio que o ERP mandou, do mais recente ao mais antigo, um por dia. */
export async function consultarCalendario(db: BancoDaAplicacao): Promise<DiaDoCalendario[]> {
  return comoLeituraDoRaw(db, (tx) =>
    linhas<DiaDoCalendario>(
      tx,
      sql`select distinct on (e.dia_negocio)
            e.dia_negocio::text as dia, e.situacao::text as situacao,
            e.linhas_extrato as "linhasDoExtrato", e.iniciada_em::text as "iniciadaEm", x.arquivo
          from audit.execucoes e left join raw.extratos x on x.execucao_id = e.id
          where e.modo = 'gravacao'
          order by e.dia_negocio desc, e.iniciada_em desc
          limit ${DIAS_DO_CALENDARIO}`,
    ),
  );
}

export interface RespostaDoExtrato {
  status: number;
  cabecalhos: Record<string, string>;
  corpo: Uint8Array | string;
}

const texto = (
  status: number,
  mensagem: string,
  extras: Record<string, string> = {},
): RespostaDoExtrato => ({
  status,
  cabecalhos: { "content-type": "text/plain; charset=utf-8", ...extras },
  corpo: mensagem,
});

const DIA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Um dia do calendário de verdade. O `Date.parse` aceita 31 de fevereiro (vira 3 de março): o dia tem que voltar igual
 * da data, senão o `::date` do Postgres recusaria depois de gastar a cota, com erro 500 (#142).
 */
function diaValido(dia: string): boolean {
  if (!DIA.test(dia)) return false;
  const data = new Date(`${dia}T00:00:00Z`);
  return !Number.isNaN(data.getTime()) && data.toISOString().slice(0, 10) === dia;
}

/** O nome que o arquivo tem na integração: `EXR_AAAAMMDD.csv`. Qualquer outro é trocado pelo do dia. */
const ARQUIVO = /^EXR_\d{8}\.csv$/;

/**
 * Download do extrato de um dia, como o ERP o mandou (colunas e campos na ordem do arquivo), pela exportação única
 * (ADR-0004, item 3). O servidor confere, nesta ordem:
 *
 * 1. o dia no formato. Pedido malformado não gasta a cota de ninguém;
 * 2. o limite de taxa `download` por IP: o extrato tem dezenas de milhares de linhas;
 * 3. o extrato do dia ainda está na janela de 7 dias.
 */
export async function baixarExtrato(
  db: BancoDaAplicacao,
  pedido: { dia: string | null },
  { ip, segredo, limite, agora }: ContextoDaRequisicao,
): Promise<RespostaDoExtrato> {
  const dia = pedido.dia ?? "";
  if (!diaValido(dia)) {
    return texto(400, "Dia inválido: use ?dia=AAAA-MM-DD.");
  }

  let chave: string;
  try {
    chave = chaveDoIp(ip, segredo);
  } catch (e) {
    if (!(e instanceof SegredoDoLimiteInvalido)) throw e;
    return texto(503, "Download indisponível: o servidor está sem o segredo do limite de taxa.");
  }
  const consumo = await consumir(db, "download", chave, limite, agora);
  if (!consumo.permitido) {
    return texto(
      429,
      `Muitos downloads seguidos deste endereço. Tente de novo em ${consumo.tenteEmSegundos} s.`,
      { "retry-after": String(consumo.tenteEmSegundos) },
    );
  }

  const extrato = await comoLeituraDoRaw(db, async (tx) => {
    const [cabecalho] = await linhas<{ id: string; arquivo: string; cabecalho: string[] }>(
      tx,
      sql`select x.id::text as id, x.arquivo, x.cabecalho
          from raw.extratos x join audit.execucoes e on e.id = x.execucao_id
          where e.modo = 'gravacao' and e.dia_negocio = ${dia}::date
          order by e.iniciada_em desc limit 1`,
    );
    if (cabecalho === undefined) return undefined;
    const dados = await linhas<{ campos: string[] }>(
      tx,
      sql`select campos from raw.extrato_linhas where extrato_id = ${cabecalho.id}::uuid order by linha`,
    );
    return { ...cabecalho, linhas: dados.map((d) => d.campos) };
  });
  if (extrato === undefined) {
    return texto(
      404,
      "Não há extrato desse dia na janela de 7 dias: o ERP guarda só os dias mais recentes.",
    );
  }

  const arquivo = ARQUIVO.test(extrato.arquivo)
    ? extrato.arquivo
    : `EXR_${dia.replaceAll("-", "")}.csv`;
  return {
    status: 200,
    cabecalhos: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${arquivo}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
    corpo: paraCsv({ nome: arquivo, colunas: extrato.cabecalho, linhas: extrato.linhas }),
  };
}
