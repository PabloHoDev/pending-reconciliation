import type { BancoDaCrp } from "@orvalia/db";
import {
  criarSimulacao,
  defeitoDoDia,
  editarCrp,
  gerarMundo,
  gravarErp,
  implantarCrp,
  validarOpcoes,
  type DefeitoDoDia,
  type EstadoParaGravar,
  type Gabarito,
} from "@orvalia/synth";
import { sql } from "drizzle-orm";
import { CODIGOS_DE_SAIDA, gravar, type ResultadoDaExecucao } from "../execucao.ts";

type Banco = BancoDaCrp;

export interface OpcoesDaSemeadura {
  /** Primeiro dia de negócio (dia útil, `AAAA-MM-DD`). */
  inicio: string;
  /** Quantos dias úteis gravar. */
  dias: number;
  semente: number;
}

export interface TamanhoDeTabela {
  tabela: string;
  bytes: number;
}

export interface ResumoDaSemeadura {
  primeiroDia: string;
  ultimoDia: string;
  gravados: number;
  /** Dias que as travas da seção 4 recusaram, como recusariam no ar. */
  recusados: { dia: string; mensagem: string }[];
  /** Dias com volume fora do normal: recusados sem confirmação e gravados com a do operador simulado (#109). */
  confirmados: string[];
  /** Protocolos que a gravação mandou para devoluções no período (RN-07). */
  devolucoes: number;
  /** Bytes do banco antes do `VACUUM FULL`: o espaço que as linhas apagadas pela limpeza ainda ocupam. */
  totalAntesDoVacuum: number;
  /** Bytes de cada schema e das maiores tabelas, já compactados. */
  schemas: TamanhoDeTabela[];
  tabelas: TamanhoDeTabela[];
  total: number;
}

/** Um banco que já tem CRP ou ERP não é semeado: a semeadura monta o mundo do zero. */
export class SemeaduraRecusada extends Error {
  override name = "SemeaduraRecusada";
}

async function contar(db: Banco, tabela: string): Promise<number> {
  const r = await db.execute<{ n: number }>(sql.raw(`select count(*)::int as n from ${tabela}`));
  return r.rows[0]?.n ?? 0;
}

/** Quem confirma, no seed, o dia com volume fora do normal (#109): o operador simulado do demo. */
export const CONFIRMACAO_DO_SEED =
  "Operador simulado do seed do demo: volume conferido na conferência do dia";

/**
 * O seed do demo (#91): monta num banco vazio o mundo da semente com `dias` dias úteis já gravados, como o ar vai
 * nascer (`telas.md`, seção 3). Implanta a CRP e, a cada dia, simula o ERP, grava o extrato pelo motor (modo
 * gravação, com as travas da seção 4) e deixa as equipes simuladas editarem o acompanhamento, como `orv_web`. No fim,
 * grava o estado do ERP no schema `erp`, compacta o banco e mede o tamanho dele contra o orçamento do plano
 * gratuito.
 *
 * A limpeza da janela de 7 dias apaga as linhas de `raw`, `staging` e `audit.funil_linhas`, mas o espaço só volta com
 * `VACUUM`, e o PGlite não roda o autovacuum: sem compactar, 60 dias deixavam ~2 GB, quase tudo linha apagada. Por
 * isso a semeadura termina com `VACUUM FULL`, e o banco do demo nasce só com o que vale (#96).
 *
 * Tudo em memória: os extratos não vão para disco. Um dia recusado pelas travas fica recusado, como ficaria no ar; um
 * erro para a semeadura no dia em que aconteceu.
 */
export async function semear(
  db: Banco,
  opcoes: OpcoesDaSemeadura,
  progresso: (mensagem: string) => void = () => {},
): Promise<ResumoDaSemeadura> {
  validarOpcoes({ ...opcoes, saida: "" });
  if ((await contar(db, "crp.protocolos")) > 0 || (await contar(db, "erp.calendario")) > 0) {
    throw new SemeaduraRecusada(
      "O banco já tem CRP ou ERP: a semeadura monta o mundo num banco vazio. Apague a pasta do PGlite (ou use outro PGLITE_DIR) e rode de novo.",
    );
  }

  const mundo = gerarMundo(opcoes.semente);
  progresso("Aquecendo o ERP…");
  const sim = criarSimulacao(mundo, opcoes.inicio);
  const carga = sim.cargaInicial.flatMap((p) => {
    const r = sim.erp.repasses.get(p);
    return r === undefined ? [] : [structuredClone(r)];
  });
  // Antes do primeiro `avancar`, o ERP aquecido está no dia útil anterior ao primeiro extrato.
  const implantacao = await implantarCrp(db, { mundo, dia: sim.erp.dia, carga });
  progresso(`CRP implantada em ${implantacao.dia}: ${carga.length} protocolos na carga inicial.`);

  const gabaritos: Gabarito[] = [];
  const recusados: ResumoDaSemeadura["recusados"] = [];
  const confirmados: string[] = [];
  let gravados = 0;
  let devolucoes = 0;
  let ultimoExtrato: EstadoParaGravar["ultimoExtrato"] = null;
  for (let i = 0; i < opcoes.dias; i++) {
    const dia = sim.avancar();
    gabaritos.push(dia.gabarito);
    ultimoExtrato = { dia: dia.dia, arquivo: dia.arquivo, csv: dia.csv };
    const entrada = { dia: dia.dia, arquivo: dia.arquivo, texto: dia.csv };
    let r: ResultadoDaExecucao = await gravar(db, entrada);
    // A trava de anomalia (#109) recusa o dia e o operador confere e confirma, como faria no ar. As duas execuções
    // ficam no histórico.
    if (r.codigoSaida === CODIGOS_DE_SAIDA.recusada_por_anomalia) {
      r = await gravar(db, { ...entrada, confirmacaoDeAnomalia: CONFIRMACAO_DO_SEED });
      confirmados.push(dia.dia);
    }
    if (r.situacao === "recusada") {
      recusados.push({ dia: dia.dia, mensagem: r.mensagem ?? "" });
    } else {
      gravados++;
      devolucoes +=
        r.estados?.mudancas.filter(
          (m) => m.depois.destino === "devolucao" && m.antes.destino !== "devolucao",
        ).length ?? 0;
    }
    const equipes = await editarCrp(db, dia.dia, opcoes.semente);
    progresso(
      `${dia.dia}: ${r.situacao}${r.situacao === "recusada" ? ` (${r.mensagem})` : ""}; equipes editaram ${equipes.editados}.`,
    );
  }

  progresso("Gravando o ERP no banco…");
  const defeitos = gabaritos.flatMap((g) => {
    const defeito: DefeitoDoDia | null = defeitoDoDia(opcoes.semente, g.dia);
    return defeito ? [{ dia: g.dia, defeito }] : [];
  });
  // O último extrato vai para a caixa de saída do ERP: o primeiro avanço no ar relê dele o extrato velho (#139).
  await gravarErp(db, {
    mundo,
    erp: sim.erp,
    inicio: opcoes.inicio,
    defeitos,
    gabaritos,
    ultimoExtrato,
  });

  const { total: totalAntesDoVacuum } = await medirTamanho(db);
  progresso("Compactando o banco (VACUUM FULL)…");
  await db.execute(sql`vacuum full`);
  const tamanhos = await medirTamanho(db);
  return {
    totalAntesDoVacuum,
    primeiroDia: gabaritos[0]?.dia ?? opcoes.inicio,
    ultimoDia: sim.erp.dia,
    gravados,
    recusados,
    confirmados,
    devolucoes,
    ...tamanhos,
  };
}

/**
 * Bytes de cada schema e das 10 maiores tabelas, views materializadas incluídas (dados, índices e TOAST:
 * `pg_total_relation_size`).
 */
export async function medirTamanho(
  db: Banco,
): Promise<Pick<ResumoDaSemeadura, "schemas" | "tabelas" | "total">> {
  const r = await db.execute<{ schema: string; tabela: string; bytes: string }>(sql`
    select n.nspname as schema, n.nspname || '.' || c.relname as tabela,
      pg_total_relation_size(c.oid)::text as bytes
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'm') and n.nspname in ('analytics', 'crp', 'audit', 'raw', 'staging', 'erp')`);
  const linhas = r.rows.map((l) => ({
    schema: l.schema,
    tabela: l.tabela,
    bytes: Number(l.bytes),
  }));
  const porSchema = new Map<string, number>();
  for (const l of linhas) porSchema.set(l.schema, (porSchema.get(l.schema) ?? 0) + l.bytes);
  return {
    schemas: [...porSchema]
      .map(([tabela, bytes]) => ({ tabela, bytes }))
      .sort((a, b) => b.bytes - a.bytes),
    tabelas: linhas
      .map(({ tabela, bytes }) => ({ tabela, bytes }))
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 10),
    total: linhas.reduce((s, l) => s + l.bytes, 0),
  };
}
