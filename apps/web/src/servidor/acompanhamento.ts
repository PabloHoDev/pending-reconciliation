import { schema, SITUACOES_GRAVADAS, type Equipe, type Fase } from "@orvalia/db";
import { and, asc, count, desc, eq, gte, inArray, lte, sql, type SQL } from "drizzle-orm";
import type { Origem } from "../components/origem-dos-dados.tsx";
import {
  FAIXAS_DE_IDADE,
  padraoDaBusca,
  SEM_ESTAGIO,
  type FiltrosDoAcompanhamento,
} from "../lib/filtros-do-acompanhamento.ts";
import type { Paginacao } from "../lib/paginacao.ts";
import { PAPEL_DA_APLICACAO, type BancoDaAplicacao } from "./autorizacao.ts";

/**
 * As consultas da tela de acompanhamento (#126), sobre `crp.v_acompanhamento`. Cada uma roda numa transação como
 * `orv_web`: a leitura também fica no menor privilégio, e a view (`security_invoker`) lê com ele.
 */

const v = schema.vAcompanhamento;

export interface LinhaDoAcompanhamento {
  protocolo: string;
  parceiro: string;
  praca: string;
  fase: Fase;
  valor: number;
  dataInicio: string;
  idadeDias: number | null;
  analistaHub: string | null;
  estagioHub: string | null;
  obsHub: string | null;
  analistaCentral: string | null;
  estagioCentral: string | null;
  obsCentral: string | null;
  versao: number;
}

export interface PaginaDoAcompanhamento {
  linhas: LinhaDoAcompanhamento[];
  /** Protocolos da guia com os filtros, em todas as páginas. */
  total: number;
  /** Protocolos de cada região com os mesmos filtros, para o número de cada guia. */
  porRegiao: Record<string, number>;
}

/** As condições dos filtros, menos a região, que a contagem por guia agrupa. */
function condicoes(filtros: FiltrosDoAcompanhamento): SQL[] {
  const lista: SQL[] = [];
  if (filtros.fase !== undefined) lista.push(eq(v.fase, filtros.fase));
  if (filtros.parceiro !== undefined) {
    lista.push(sql`${v.parceiro} ilike ${padraoDaBusca(filtros.parceiro)}`);
  }
  if (filtros.idade !== undefined) {
    const { de, ate } = FAIXAS_DE_IDADE[filtros.idade];
    lista.push(gte(v.idadeDias, de));
    if (ate !== undefined) lista.push(lte(v.idadeDias, ate));
  }
  if (filtros.estagio === SEM_ESTAGIO) {
    lista.push(sql`(${v.estagioHub} is null and ${v.estagioCentral} is null)`);
  } else if (filtros.estagio !== undefined) {
    lista.push(
      sql`(${v.estagioHub} = ${filtros.estagio} or ${v.estagioCentral} = ${filtros.estagio})`,
    );
  }
  return lista;
}

export async function consultarAcompanhamento(
  db: BancoDaAplicacao,
  filtros: FiltrosDoAcompanhamento,
  paginacao: Paginacao,
): Promise<PaginaDoAcompanhamento> {
  const comuns = condicoes(filtros);
  const daGuia = and(eq(v.regiao, filtros.regiao), ...comuns);
  return db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DA_APLICACAO}`));
    const linhas = await tx
      .select({
        protocolo: v.protocolo,
        parceiro: v.parceiro,
        praca: v.praca,
        fase: v.fase,
        valor: v.valor,
        dataInicio: v.dataInicio,
        idadeDias: v.idadeDias,
        analistaHub: v.analistaHub,
        estagioHub: v.estagioHub,
        obsHub: v.obsHub,
        analistaCentral: v.analistaCentral,
        estagioCentral: v.estagioCentral,
        obsCentral: v.obsCentral,
        versao: v.versao,
      })
      .from(v)
      .where(daGuia)
      // Os mais antigos primeiro: é a fila que a equipe trabalha.
      .orderBy(desc(v.idadeDias), asc(v.protocolo))
      .limit(paginacao.tamanho)
      .offset(paginacao.deslocamento);
    const grupos = await tx
      .select({ regiao: v.regiao, protocolos: count() })
      .from(v)
      .where(comuns.length > 0 ? and(...comuns) : undefined)
      .groupBy(v.regiao);
    const porRegiao = Object.fromEntries(grupos.map((g) => [g.regiao, g.protocolos]));
    return {
      linhas: linhas.map((l) => ({ ...l, valor: Number(l.valor) })),
      total: porRegiao[filtros.regiao] ?? 0,
      porRegiao,
    };
  });
}

/**
 * Os analistas que a equipe pode pôr no protocolo (RN-09): os ativos da equipe e, no hub, da região. A mesma regra
 * que `editarCampoDaEquipe` confere no servidor; aqui ela só monta a lista da tela.
 */
export async function analistasAtivos(
  db: BancoDaAplicacao,
  equipe: Equipe,
  regiao: string,
): Promise<string[]> {
  const { membrosEquipe } = schema;
  return db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DA_APLICACAO}`));
    const membros = await tx
      .select({ nome: membrosEquipe.nome })
      .from(membrosEquipe)
      .where(
        and(
          eq(membrosEquipe.equipe, equipe),
          eq(membrosEquipe.ativo, true),
          equipe === "hub" ? eq(membrosEquipe.regiao, regiao) : undefined,
        ),
      )
      .orderBy(asc(membrosEquipe.nome));
    return membros.map((m) => m.nome);
  });
}

/**
 * De onde vêm os números (telas.md, seção 5): a última gravação concluída e o dia de negócio dela. O acompanhamento
 * mostra a CRP como está agora, com as edições das equipes depois dessa gravação.
 */
export async function origemDosDados(db: BancoDaAplicacao): Promise<Origem> {
  const { execucoes } = schema;
  return db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DA_APLICACAO}`));
    const [ultima] = await tx
      .select({ id: execucoes.id, dia: execucoes.diaNegocio, iniciadaEm: execucoes.iniciadaEm })
      .from(execucoes)
      .where(
        and(eq(execucoes.modo, "gravacao"), inArray(execucoes.situacao, [...SITUACOES_GRAVADAS])),
      )
      .orderBy(desc(execucoes.diaNegocio))
      .limit(1);
    if (ultima === undefined) return { diaDeNegocio: null, execucao: null };
    return {
      diaDeNegocio: ultima.dia,
      execucao: { id: ultima.id.slice(0, 8), iniciadaEm: ultima.iniciadaEm },
    };
  });
}
