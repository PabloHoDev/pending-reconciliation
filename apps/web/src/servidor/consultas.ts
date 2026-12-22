import type { Destino, Fase, TransacaoDaCrp } from "@orvalia/db";
import { sql, type SQL } from "drizzle-orm";
import {
  padraoDaBusca,
  type CampoObrigatorio,
  type FiltrosDasDevolucoes,
  type FiltrosDasQuebras,
  type FiltrosDoArquivo,
  type SituacaoDaDevolucao,
} from "../lib/consultas.ts";
import type { Paginacao } from "../lib/paginacao.ts";
import { PAPEL_DA_APLICACAO, type BancoDaAplicacao } from "./autorizacao.ts";

/**
 * As telas de consulta da CRP (#131), sobre as views da migration `0022`: o arquivo (RN-06), as devoluções (RN-07) e
 * as quebras de regra (RN-08). Os filtros chegam já conferidos e vão ao SQL como parâmetro; a página sai do banco.
 */

interface Pagina<T> {
  linhas: T[];
  total: number;
}

async function linhas<T>(tx: TransacaoDaCrp, consulta: SQL): Promise<T[]> {
  const { rows } = await tx.execute(consulta);
  return rows as T[];
}

function comoOrvWeb<T>(
  db: BancoDaAplicacao,
  corpo: (tx: TransacaoDaCrp) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DA_APLICACAO}`));
    return corpo(tx);
  });
}

/** As condições comuns: região exata e parte do nome do parceiro, sem diferença de maiúsculas. */
function comuns(f: { regiao?: string; parceiro?: string }): SQL[] {
  const partes: SQL[] = [];
  if (f.regiao !== undefined) partes.push(sql`v.regiao = ${f.regiao}`);
  if (f.parceiro !== undefined) partes.push(sql`v.parceiro ilike ${padraoDaBusca(f.parceiro)}`);
  return partes;
}

const onde = (partes: SQL[]) => (partes.length === 0 ? sql`true` : sql.join(partes, sql` and `));

async function paginar<T>(
  tx: TransacaoDaCrp,
  view: SQL,
  colunas: SQL,
  condicao: SQL,
  ordem: SQL,
  paginacao: Paginacao,
): Promise<Pagina<T>> {
  const [contagem] = await linhas<{ n: number }>(
    tx,
    sql`select count(*)::int as n from ${view} v where ${condicao}`,
  );
  const pagina = await linhas<T>(
    tx,
    sql`select ${colunas} from ${view} v where ${condicao} order by ${ordem}
        limit ${paginacao.tamanho} offset ${paginacao.deslocamento}`,
  );
  return { linhas: pagina, total: contagem?.n ?? 0 };
}

/** O que as três telas mostram de cada protocolo. */
interface Comum {
  protocolo: string;
  regiao: string;
  praca: string;
  parceiro: string;
  area: string | null;
  status: string | null;
  fase: Fase;
  valor: number;
}

const COLUNAS_COMUNS = sql`v.protocolo, v.regiao, v.praca, v.parceiro, v.area::text as area,
  v.status::text as status, v.fase::text as fase, v.valor::float8 as valor`;

// Arquivo (RN-06)

export interface LinhaDoArquivo extends Comum {
  anoDeposito: number;
  dataDeposito: string;
  dataConclusao: string | null;
  estagioHub: string | null;
  estagioCentral: string | null;
  /** O dia de negócio em que o protocolo chegou ao arquivo, e a gravação que o trouxe (nula: implantação). */
  chegouEm: string | null;
  execucaoId: string | null;
}

/** As guias do arquivo: cada ano do depósito com quantos protocolos tem, do mais recente ao mais antigo. */
export async function anosDoArquivo(
  db: BancoDaAplicacao,
): Promise<{ ano: number; protocolos: number }[]> {
  return comoOrvWeb(db, (tx) =>
    linhas(
      tx,
      sql`select ano_deposito as ano, count(*)::int as protocolos from crp.v_arquivo
          group by ano_deposito order by ano_deposito desc`,
    ),
  );
}

export async function consultarArquivo(
  db: BancoDaAplicacao,
  filtros: FiltrosDoArquivo,
  paginacao: Paginacao,
): Promise<Pagina<LinhaDoArquivo>> {
  const partes = comuns(filtros);
  if (filtros.ano !== undefined) partes.push(sql`v.ano_deposito = ${filtros.ano}`);
  return comoOrvWeb(db, (tx) =>
    paginar<LinhaDoArquivo>(
      tx,
      sql`crp.v_arquivo`,
      sql`${COLUNAS_COMUNS}, v.ano_deposito as "anoDeposito", v.data_deposito::text as "dataDeposito",
          v.data_conclusao::text as "dataConclusao", v.estagio_hub as "estagioHub",
          v.estagio_central as "estagioCentral", v.chegou_em::text as "chegouEm",
          v.execucao_id::text as "execucaoId"`,
      onde(partes),
      sql`v.data_conclusao desc nulls last, v.protocolo`,
      paginacao,
    ),
  );
}

// Devoluções (RN-07)

export interface LinhaDaDevolucao extends Comum {
  situacao: SituacaoDaDevolucao;
  destino: Destino;
  estagioHub: string | null;
  estagioCentral: string | null;
  chegouEm: string | null;
  execucaoId: string | null;
  /** Quando a equipe registrou o último DEVOLVIDO, no marcado que segue no acompanhamento (ISO). */
  marcadoEm: string | null;
}

/** Quantos protocolos há em cada situação, para as guias da tela. */
export async function situacoesDasDevolucoes(
  db: BancoDaAplicacao,
): Promise<Partial<Record<SituacaoDaDevolucao, number>>> {
  const contagem = await comoOrvWeb(db, (tx) =>
    linhas<{ situacao: SituacaoDaDevolucao; n: number }>(
      tx,
      sql`select situacao, count(*)::int as n from crp.v_devolucoes group by situacao`,
    ),
  );
  return Object.fromEntries(contagem.map((c) => [c.situacao, c.n]));
}

export async function consultarDevolucoes(
  db: BancoDaAplicacao,
  filtros: FiltrosDasDevolucoes,
  paginacao: Paginacao,
): Promise<Pagina<LinhaDaDevolucao>> {
  const partes = comuns(filtros);
  if (filtros.situacao !== undefined) partes.push(sql`v.situacao = ${filtros.situacao}`);
  const pagina = await comoOrvWeb(db, (tx) =>
    paginar<LinhaDaDevolucao & { marcado_ms: number | null }>(
      tx,
      sql`crp.v_devolucoes`,
      sql`${COLUNAS_COMUNS}, v.situacao, v.destino::text as destino, v.estagio_hub as "estagioHub",
          v.estagio_central as "estagioCentral", v.chegou_em::text as "chegouEm",
          v.execucao_id::text as "execucaoId", (extract(epoch from v.marcado_em) * 1000)::float8 as marcado_ms`,
      onde(partes),
      sql`v.chegou_em desc nulls first, v.marcado_em desc nulls last, v.protocolo`,
      paginacao,
    ),
  );
  return {
    total: pagina.total,
    linhas: pagina.linhas.map(({ marcado_ms, ...l }) => ({
      ...l,
      marcadoEm: marcado_ms === null ? null : new Date(Number(marcado_ms)).toISOString(),
    })),
  };
}

// Quebras de regra (RN-08)

export interface LinhaDaQuebra extends Comum {
  campo: CampoObrigatorio;
  destino: Destino;
  /** O dia de negócio da primeira gravação que apontou a quebra, e qual foi. */
  desde: string;
  execucaoId: string;
  /** O dia da última gravação que apontou, de que jeito (`extrato` ou `crp`) e em quantas gravações. */
  ultimaVez: string;
  origemUltima: "extrato" | "crp";
  gravacoes: number;
  /** O campo continua em branco na CRP agora. */
  emBrancoNaCrp: boolean;
}

export async function consultarQuebras(
  db: BancoDaAplicacao,
  filtros: FiltrosDasQuebras,
  paginacao: Paginacao,
): Promise<Pagina<LinhaDaQuebra>> {
  const partes = comuns(filtros);
  if (filtros.campo !== undefined) partes.push(sql`v.campo = ${filtros.campo}`);
  return comoOrvWeb(db, (tx) =>
    paginar<LinhaDaQuebra>(
      tx,
      sql`crp.v_quebras_regra`,
      sql`${COLUNAS_COMUNS}, v.campo, v.destino::text as destino, v.desde::text as desde,
          v.execucao_id::text as "execucaoId", v.ultima_vez::text as "ultimaVez",
          v.origem_ultima as "origemUltima", v.gravacoes, v.em_branco_na_crp as "emBrancoNaCrp"`,
      onde(partes),
      sql`v.ultima_vez desc, v.protocolo, v.campo`,
      paginacao,
    ),
  );
}

/** A última gravação, para a tela de quebras levar às quebras que ela registrou (as do extrato inclusive). */
export async function ultimaGravacao(db: BancoDaAplicacao): Promise<string | null> {
  const [ultima] = await comoOrvWeb(db, (tx) =>
    linhas<{ id: string }>(
      tx,
      sql`select id::text as id from audit.execucoes
          where modo = 'gravacao' and situacao in ('gravada', 'gravada_com_pendencia_painel')
          order by dia_negocio desc limit 1`,
    ),
  );
  return ultima?.id ?? null;
}
