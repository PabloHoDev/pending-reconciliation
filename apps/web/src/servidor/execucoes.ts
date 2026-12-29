import {
  RESULTADOS_DO_FUNIL,
  SITUACOES_GRAVADAS,
  type ModoExecucao,
  type ResultadoDoFunil,
  type SituacaoExecucao,
  type TransacaoDaCrp,
} from "@orvalia/db";
import { sql, type SQL } from "drizzle-orm";
import type { Celula } from "../lib/exportacao.ts";
import {
  contagensDoResumo,
  descreverAviso,
  NOMES_DAS_SITUACOES,
  NOMES_DOS_AVISOS,
  NOMES_DOS_MODOS,
  temposDoResumo,
  type AbaDaExecucao,
} from "../lib/execucoes.ts";
import { formatarData, formatarDataHora, formatarDuracao } from "../lib/formatos.ts";
import type { Paginacao } from "../lib/paginacao.ts";
import { NOMES_DO_FUNIL } from "../lib/painel.ts";
import { PAPEL_DA_APLICACAO, type BancoDaAplicacao } from "./autorizacao.ts";

/**
 * As consultas das execuções (#128): o histórico e a conferência de cada execução, aba por aba. A mesma função monta
 * a aba da tela (uma página) e a do download (todas as linhas), para o arquivo nunca dizer outra coisa que a tela.
 *
 * Numa gravação, as abas da CRP saem do que a execução deixou gravado: o período que ela abriu em
 * `crp.protocolos_historico` (SCD2), comparado com o período que ela fechou. Sem período anterior, o protocolo nasceu
 * nela (Novos). A simulação não grava na CRP: dela ficam as contagens, os avisos, as quebras e o funil. A que a
 * aplicação roda ("Simular agora", #129) guarda em `demo.simulacoes` o que faria com cada protocolo, nas mesmas
 * colunas, e as abas dela mostram essa lista.
 */

export interface ResumoDaExecucao {
  id: string;
  dia: string;
  modo: ModoExecucao;
  situacao: SituacaoExecucao;
  iniciadaEm: string;
  duracaoMs: number | null;
  extratoSha256: string | null;
  linhasExtrato: number | null;
  versaoMotor: string;
  versaoRegras: string;
  tentativas: number;
  contagens: Record<string, number>;
  /** O maior |z| entre os volumes vigiados (ADR-0007); nulo sem histórico ou na recusa. */
  scoreMaximo: number | null;
  anomala: boolean;
  /**
   * O motor avaliou o volume. Não avalia na execução recusada antes de contar o dia, nem na simulação de um dia que
   * já tem gravação (#242).
   */
  anomaliaAvaliada: boolean;
}

export interface Execucao extends ResumoDaExecucao {
  codigoSaida: number | null;
  mensagem: string | null;
  temposMs: Record<string, number>;
  funil: { resultado: ResultadoDoFunil; linhas: number }[];
}

export interface ColunaDaAba {
  chave: string;
  titulo: string;
  numerica?: boolean;
  /** Valor em reais: a tela formata como moeda. Só pela marca, nunca pelo nome da chave (#240). */
  moeda?: boolean;
}

export interface ConteudoDaAba {
  colunas: ColunaDaAba[];
  linhas: Celula[][];
  /** Linhas da aba em todas as páginas. */
  total: number;
  /** Por que a aba não tem linhas nesta execução, quando não é por estar vazia. */
  indisponivel?: string;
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

const COLUNAS_DO_RESUMO = sql`
  e.id::text as id, e.dia_negocio::text as dia, e.modo::text as modo, e.situacao::text as situacao,
  (extract(epoch from e.iniciada_em) * 1000)::float8 as iniciada_ms,
  (extract(epoch from e.terminada_em - e.iniciada_em) * 1000)::float8 as duracao_ms,
  e.extrato_sha256, e.linhas_extrato, e.versao_motor, e.versao_regras, e.tentativas, e.contagens,
  (select max(abs((m.value ->> 'score')::float8)) from jsonb_each(e.anomalia -> 'metricas') m) as score_maximo,
  coalesce((e.anomalia ->> 'anomala')::boolean, false) as anomala, e.anomalia is not null as anomalia_avaliada`;

interface LinhaDoResumo {
  id: string;
  dia: string;
  modo: ModoExecucao;
  situacao: SituacaoExecucao;
  iniciada_ms: number;
  duracao_ms: number | null;
  extrato_sha256: string | null;
  linhas_extrato: number | null;
  versao_motor: string;
  versao_regras: string;
  tentativas: number;
  contagens: Record<string, number>;
  score_maximo: number | null;
  anomala: boolean;
  anomalia_avaliada: boolean;
}

function resumo(l: LinhaDoResumo): ResumoDaExecucao {
  return {
    id: l.id,
    dia: l.dia,
    modo: l.modo,
    situacao: l.situacao,
    iniciadaEm: new Date(Number(l.iniciada_ms)).toISOString(),
    duracaoMs: l.duracao_ms === null ? null : Math.round(Number(l.duracao_ms)),
    extratoSha256: l.extrato_sha256,
    linhasExtrato: l.linhas_extrato,
    versaoMotor: l.versao_motor,
    versaoRegras: l.versao_regras,
    tentativas: l.tentativas,
    contagens: l.contagens,
    scoreMaximo: l.score_maximo === null ? null : Number(l.score_maximo),
    anomala: l.anomala,
    anomaliaAvaliada: l.anomalia_avaliada,
  };
}

/** O histórico de execuções, da mais recente para a mais antiga. */
export async function listarExecucoes(
  db: BancoDaAplicacao,
  paginacao: Paginacao,
): Promise<{ linhas: ResumoDaExecucao[]; total: number }> {
  return comoOrvWeb(db, async (tx) => {
    const [contagem] = await linhas<{ n: number }>(
      tx,
      sql`select count(*)::int as n from audit.execucoes`,
    );
    const pagina = await linhas<LinhaDoResumo>(
      tx,
      sql`select ${COLUNAS_DO_RESUMO} from audit.execucoes e
          order by e.dia_negocio desc, e.iniciada_em desc, e.id
          limit ${paginacao.tamanho} offset ${paginacao.deslocamento}`,
    );
    return { linhas: pagina.map(resumo), total: contagem?.n ?? 0 };
  });
}

/** Uma execução, ou nada quando o id não existe. O id já vem conferido (`lerIdDaExecucao`). */
export async function lerExecucao(db: BancoDaAplicacao, id: string): Promise<Execucao | undefined> {
  return comoOrvWeb(db, async (tx) => {
    const [linha] = await linhas<
      LinhaDoResumo & {
        codigo_saida: number | null;
        mensagem: string | null;
        tempos_ms: Record<string, number>;
      }
    >(
      tx,
      sql`select ${COLUNAS_DO_RESUMO}, e.codigo_saida, e.mensagem, e.tempos_ms
          from audit.execucoes e where e.id = ${id}::uuid`,
    );
    if (linha === undefined) return undefined;
    const funil = await linhas<{ resultado: ResultadoDoFunil; linhas: number }>(
      tx,
      sql`select resultado::text as resultado, linhas from audit.funil where execucao_id = ${id}::uuid`,
    );
    return {
      ...resumo(linha),
      codigoSaida: linha.codigo_saida,
      mensagem: linha.mensagem,
      temposMs: linha.tempos_ms,
      // Sem linha nenhuma em `audit.funil`, o funil não rodou: a lista fica vazia, em vez de zeros (#240).
      funil:
        funil.length === 0
          ? []
          : RESULTADOS_DO_FUNIL.map((resultado) => ({
              resultado,
              linhas: funil.find((f) => f.resultado === resultado)?.linhas ?? 0,
            })),
    };
  });
}

/**
 * Os períodos que a gravação abriu, cada um com o que ela fechou (o estado de antes). Sem período anterior, o
 * protocolo nasceu na execução. Uma gravação por dia (idempotência) garante um período fechado por dia.
 */
const periodos = (id: string) => sql`
  select h.protocolo, pc.nome as parceiro, p.regiao, p.praca, p.valor,
    a.area::text as area_antes, h.area::text as area, a.status::text as status_antes, h.status::text as status,
    a.fase::text as fase_antes, h.fase::text as fase, a.destino::text as destino_antes, h.destino::text as destino,
    a.protocolo is null as nasceu
  from crp.protocolos_historico h
  join crp.protocolos p on p.protocolo = h.protocolo
  join crp.parceiros_carteira pc on pc.id = p.parceiro_id
  left join crp.protocolos_historico a on a.protocolo = h.protocolo and a.valido_ate = h.valido_de
  where h.execucao_id = ${id}::uuid`;

/**
 * O mesmo formato de `periodos`, para a simulação pela aplicação: o antes e o depois de cada protocolo vêm da lista
 * que ela guardou. O parceiro, a região e o valor vêm da CRP; o protocolo novo, que a CRP ainda não tem, leva o
 * parceiro da carteira pelo nome normalizado do extrato.
 */
const periodosDaSimulacao = (id: string) => sql`
  select x.protocolo, coalesce(pc.nome, pn.nome) as parceiro, coalesce(p.regiao, pn.regiao) as regiao,
    p.praca, coalesce(p.valor, x.valor) as valor, x.area_antes, x.area, x.status_antes, x.status,
    x.fase_antes, x.fase, x.destino_antes, x.destino, x.nasceu
  from demo.simulacoes s
  cross join jsonb_to_recordset(s.protocolos) as x(
    protocolo text, nasceu boolean, parceiro_normalizado text, valor numeric, area_antes text, area text,
    status_antes text, status text, fase_antes text, fase text, destino_antes text, destino text)
  left join crp.protocolos p on p.protocolo = x.protocolo
  left join crp.parceiros_carteira pc on pc.id = p.parceiro_id
  left join crp.parceiros_carteira pn on pn.nome_normalizado = x.parceiro_normalizado
  where s.execucao_id = ${id}::uuid`;

const FILTRO_DA_ABA: Partial<Record<AbaDaExecucao, SQL>> = {
  novos: sql`nasceu`,
  atualizacoes: sql`not nasceu and (area is distinct from area_antes or status is distinct from status_antes)`,
  conclusao: sql`not nasceu and fase = 'CONCLUIDO' and fase_antes <> 'CONCLUIDO'`,
  arquivo: sql`not nasceu and destino_antes = 'acompanhamento' and destino = 'arquivo'`,
  devolucao: sql`not nasceu and destino_antes = 'acompanhamento' and destino = 'devolucao'`,
};

const COLUNAS_DA_CRP: Record<
  "novos" | "atualizacoes" | "conclusao" | "arquivo" | "devolucao",
  ColunaDaAba[]
> = {
  novos: [
    { chave: "protocolo", titulo: "Protocolo" },
    { chave: "parceiro", titulo: "Parceiro" },
    { chave: "regiao", titulo: "Região" },
    { chave: "praca", titulo: "Praça" },
    { chave: "area", titulo: "Área" },
    { chave: "status", titulo: "Status" },
    { chave: "fase", titulo: "Fase" },
    { chave: "valor", titulo: "Valor (R$)", numerica: true, moeda: true },
  ],
  atualizacoes: [
    { chave: "protocolo", titulo: "Protocolo" },
    { chave: "parceiro", titulo: "Parceiro" },
    { chave: "regiao", titulo: "Região" },
    { chave: "area_antes", titulo: "Área antes" },
    { chave: "area", titulo: "Área depois" },
    { chave: "status_antes", titulo: "Status antes" },
    { chave: "status", titulo: "Status depois" },
    { chave: "fase", titulo: "Fase depois" },
  ],
  conclusao: [
    { chave: "protocolo", titulo: "Protocolo" },
    { chave: "parceiro", titulo: "Parceiro" },
    { chave: "regiao", titulo: "Região" },
    { chave: "area", titulo: "Área" },
    { chave: "status", titulo: "Status" },
    { chave: "destino", titulo: "Destino" },
    { chave: "valor", titulo: "Valor (R$)", numerica: true, moeda: true },
  ],
  arquivo: [
    { chave: "protocolo", titulo: "Protocolo" },
    { chave: "parceiro", titulo: "Parceiro" },
    { chave: "regiao", titulo: "Região" },
    { chave: "area", titulo: "Área" },
    { chave: "status", titulo: "Status" },
    { chave: "valor", titulo: "Valor (R$)", numerica: true, moeda: true },
  ],
  devolucao: [
    { chave: "protocolo", titulo: "Protocolo" },
    { chave: "parceiro", titulo: "Parceiro" },
    { chave: "regiao", titulo: "Região" },
    { chave: "fase", titulo: "Fase" },
    { chave: "valor", titulo: "Valor (R$)", numerica: true, moeda: true },
  ],
};

const SEM_CRP =
  "Esta simulação rodou pela linha de comando, que não guarda a lista: o que ela faria está nas contagens do Resumo. A lista por protocolo aparece na gravação e na simulação pela aplicação.";
const SEM_DIA = "A execução parou antes de calcular o dia: veja o motivo no Resumo.";

function celula(valor: unknown, numerica: boolean | undefined): Celula {
  if (valor === null || valor === undefined) return null;
  if (numerica) return Number(valor);
  return typeof valor === "number" ? valor : String(valor);
}

/** Consulta uma aba em forma de tabela: com `paginacao`, só aquela página; sem, todas as linhas (download). */
async function tabela(
  tx: TransacaoDaCrp,
  colunas: ColunaDaAba[],
  base: SQL,
  ordem: SQL,
  paginacao: Paginacao | null,
  converter: (linha: Record<string, unknown>) => Celula[] = (l) =>
    colunas.map((c) => celula(l[c.chave], c.numerica)),
): Promise<ConteudoDaAba> {
  const [contagem] = await linhas<{ n: number }>(
    tx,
    sql`select count(*)::int as n from (${base}) q`,
  );
  const pagina =
    paginacao === null ? sql`` : sql` limit ${paginacao.tamanho} offset ${paginacao.deslocamento}`;
  const resultado = await linhas<Record<string, unknown>>(
    tx,
    sql`select * from (${base}) q order by ${ordem}${pagina}`,
  );
  return {
    colunas,
    linhas: resultado.map(converter),
    total: contagem?.n ?? 0,
  };
}

const vazia = (colunas: ColunaDaAba[], indisponivel: string): ConteudoDaAba => ({
  colunas,
  linhas: [],
  total: 0,
  indisponivel,
});

function linhasDoResumo(e: Execucao): Celula[][] {
  const linhas: Celula[][] = [
    ["Dia de negócio", formatarData(e.dia)],
    ["Modo", NOMES_DOS_MODOS[e.modo]],
    ["Situação", NOMES_DAS_SITUACOES[e.situacao]],
    ["Código de saída", e.codigoSaida],
    ["Mensagem", e.mensagem],
    ["Início", formatarDataHora(e.iniciadaEm)],
    ["Duração", formatarDuracao(e.duracaoMs)],
    ["SHA-256 do extrato", e.extratoSha256],
    ["Linhas do extrato", e.linhasExtrato],
    ["Versão do motor", e.versaoMotor],
    ["Versão das regras", e.versaoRegras],
    ["Tentativas", e.tentativas],
    ["Maior |z| de volume", e.scoreMaximo],
    ["Volume anômalo", e.anomala ? "sim" : e.anomaliaAvaliada ? "não" : "não avaliado"],
  ];
  for (const [nome, n] of contagensDoResumo(e.contagens)) linhas.push([`Contagem: ${nome}`, n]);
  // Execução que parou antes do funil (recusada pela trava, por exemplo) não tem `audit.funil`: zero diria que
  // nenhuma linha passou por ele.
  if (e.funil.length === 0) linhas.push(["Funil", "não rodou: a execução parou antes"]);
  for (const { resultado, linhas: n } of e.funil) {
    linhas.push([`Funil: ${NOMES_DO_FUNIL[resultado]}`, n]);
  }
  for (const [nome, ms] of temposDoResumo(e.temposMs)) linhas.push([`Tempo (ms): ${nome}`, ms]);
  return linhas;
}

/** Uma aba da execução. `paginacao` nula traz todas as linhas, para o download. */
export async function consultarAba(
  db: BancoDaAplicacao,
  execucao: Execucao,
  aba: AbaDaExecucao,
  paginacao: Paginacao | null,
): Promise<ConteudoDaAba> {
  const { id } = execucao;
  const gravada =
    execucao.modo === "gravacao" &&
    (SITUACOES_GRAVADAS as readonly string[]).includes(execucao.situacao);
  const calculou =
    execucao.situacao !== "recusada" &&
    execucao.situacao !== "erro" &&
    execucao.situacao !== "em_andamento";

  if (aba === "resumo") {
    const colunas = [
      { chave: "item", titulo: "Item" },
      { chave: "valor", titulo: "Valor" },
    ];
    const todas = linhasDoResumo(execucao);
    const fatia =
      paginacao === null
        ? todas
        : todas.slice(paginacao.deslocamento, paginacao.deslocamento + paginacao.tamanho);
    return { colunas, linhas: fatia, total: todas.length };
  }

  return comoOrvWeb(db, async (tx) => {
    // A simulação pela aplicação deixa a lista no cache (#129); a de linha de comando, só as contagens.
    const [noCache] =
      execucao.modo === "simulacao" && calculou
        ? await linhas<{ n: number }>(
            tx,
            sql`select 1 as n from demo.simulacoes where execucao_id = ${id}::uuid`,
          )
        : [];
    const fonte = gravada ? periodos(id) : noCache !== undefined ? periodosDaSimulacao(id) : null;
    switch (aba) {
      case "novos":
      case "atualizacoes":
      case "conclusao":
      case "arquivo":
      case "devolucao": {
        const colunas = COLUNAS_DA_CRP[aba];
        if (fonte === null) return vazia(colunas, calculou ? SEM_CRP : SEM_DIA);
        const filtro = FILTRO_DA_ABA[aba] as SQL;
        return tabela(
          tx,
          colunas,
          sql`select * from (${fonte}) p where ${filtro}`,
          sql`protocolo`,
          paginacao,
        );
      }
      case "quebras": {
        const colunas = [
          { chave: "protocolo", titulo: "Protocolo" },
          { chave: "campo", titulo: "Campo em branco" },
          { chave: "origem", titulo: "Onde" },
          { chave: "linha", titulo: "Linha do extrato", numerica: true },
        ];
        if (!calculou) return vazia(colunas, SEM_DIA);
        return tabela(
          tx,
          colunas,
          sql`select protocolo, campo::text as campo,
                case origem when 'extrato' then 'Extrato do dia' else 'CRP' end as origem, linha
              from audit.quebras_regra where execucao_id = ${id}::uuid`,
          sql`protocolo, campo, linha nulls last`,
          paginacao,
        );
      }
      case "por-parceiro": {
        const colunas = [
          { chave: "parceiro", titulo: "Parceiro" },
          { chave: "regiao", titulo: "Região" },
          { chave: "novos", titulo: "Novos", numerica: true },
          { chave: "atualizacoes", titulo: "Atualizações", numerica: true },
          { chave: "conclusao", titulo: "Conclusões", numerica: true },
          { chave: "arquivo", titulo: "Para o arquivo", numerica: true },
          { chave: "devolucao", titulo: "Para devolução", numerica: true },
        ];
        if (fonte === null) return vazia(colunas, calculou ? SEM_CRP : SEM_DIA);
        const conta = (aba: keyof typeof COLUNAS_DA_CRP) =>
          sql`(count(*) filter (where ${FILTRO_DA_ABA[aba] as SQL}))::int`;
        return tabela(
          tx,
          colunas,
          sql`select parceiro, regiao, ${conta("novos")} as novos, ${conta("atualizacoes")} as atualizacoes,
                ${conta("conclusao")} as conclusao, ${conta("arquivo")} as arquivo, ${conta("devolucao")} as devolucao
              from (${fonte}) p group by parceiro, regiao`,
          sql`novos + atualizacoes + conclusao + arquivo + devolucao desc, parceiro`,
          paginacao,
        );
      }
      case "avisos": {
        const colunas = [
          { chave: "tipo", titulo: "Aviso" },
          { chave: "linha", titulo: "Linha do extrato", numerica: true },
          { chave: "protocolo", titulo: "Protocolo" },
          { chave: "descricao", titulo: "Descrição" },
        ];
        return tabela(
          tx,
          colunas,
          sql`select tipo::text as tipo, linha, protocolo, detalhe from audit.avisos where execucao_id = ${id}::uuid`,
          sql`linha, tipo`,
          paginacao,
          (l) => {
            const tipo = String(l.tipo);
            const detalhe = (l.detalhe ?? {}) as Record<string, unknown>;
            return [
              NOMES_DOS_AVISOS[tipo] ?? tipo,
              celula(l.linha, true),
              celula(l.protocolo, false),
              descreverAviso(tipo, detalhe),
            ];
          },
        );
      }
      case "descartados": {
        const colunas = [
          { chave: "linha", titulo: "Linha do extrato", numerica: true },
          { chave: "protocolo", titulo: "Protocolo" },
          { chave: "motivo", titulo: "Motivo (RN-01)" },
        ];
        const descartadas = execucao.funil
          .filter((f) => f.resultado !== "novo")
          .reduce((soma, f) => soma + f.linhas, 0);
        const conteudo = await tabela(
          tx,
          colunas,
          sql`select linha, protocolo, resultado::text as motivo
              from audit.funil_linhas where execucao_id = ${id}::uuid and resultado <> 'novo'`,
          sql`linha`,
          paginacao,
          (l) => [
            celula(l.linha, true),
            celula(l.protocolo, false),
            NOMES_DO_FUNIL[l.motivo as ResultadoDoFunil] ?? String(l.motivo),
          ],
        );
        if (conteudo.total > 0) return conteudo;
        if (descartadas > 0) {
          return vazia(
            colunas,
            `O detalhe por linha fica só nos últimos 7 dias de negócio. Desta execução ficaram as contagens do funil, no Resumo (${descartadas} linhas descartadas).`,
          );
        }
        return calculou ? conteudo : vazia(colunas, SEM_DIA);
      }
    }
  });
}

/** Um volume do `audit.execucoes.anomalia` (ADR-0007), só com o que a tela do operador mostra. */
interface VolumeDaAnomalia {
  porDiaUtil: number;
  limiteInferior: number | null;
  limiteSuperior: number | null;
  anomalo: boolean;
}

/** O dia que o motor recusou pelo volume fora do normal e que ainda espera a confirmação do operador (#236). */
export interface DiaEsperandoConfirmacao {
  execucaoId: string;
  dia: string;
  recusadaEm: string;
  /** Os volumes fora da faixa, na frase do motor: "novos: 102 por dia útil, faixa normal de 12,2 a 47,8". */
  volumes: string;
}

/** A mesma frase do `descreverAnomalia` do motor, que fica em `@orvalia/engine/execucao`, fora do alcance da web. */
export function descreverVolumesForaDoNormal(anomalia: unknown): string {
  const metricas = (anomalia as { metricas?: Record<string, VolumeDaAnomalia> } | null)?.metricas;
  if (!metricas) return "";
  const numero = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
  return Object.entries(metricas)
    .filter(([, v]) => v.anomalo)
    .map(([metrica, v]) => {
      const faixa =
        v.limiteInferior === null || v.limiteSuperior === null
          ? ""
          : `, faixa normal de ${numero(Math.max(0, v.limiteInferior))} a ${numero(v.limiteSuperior)}`;
      return `${metrica}: ${numero(v.porDiaUtil)} por dia útil${faixa}`;
    })
    .join("; ");
}

/**
 * O dia atual do ERP, se a gravação dele foi recusada pelo volume (código 4, #109) e ainda não há gravação concluída.
 * Só ele importa: a confirmação vale até o avanço seguinte, que troca o extrato da caixa de saída (ADR-0015). Depois,
 * o movimento do dia recusado entra no dia seguinte (ADR-0007), e o aviso some sozinho.
 */
export async function diaEsperandoConfirmacao(
  db: BancoDaAplicacao,
  diaAtualDoErp: string | null,
): Promise<DiaEsperandoConfirmacao | undefined> {
  if (diaAtualDoErp === null) return undefined;
  const [recusa] = await comoOrvWeb(db, (tx) =>
    linhas<{ id: string; dia: string; recusada_em: string; anomalia: unknown }>(
      tx,
      sql`select e.id::text as id, e.dia_negocio::text as dia, coalesce(e.terminada_em, e.iniciada_em)::text as recusada_em,
                 e.anomalia
          from audit.execucoes e
          where e.modo = 'gravacao' and e.codigo_saida = 4 and e.dia_negocio = ${diaAtualDoErp}::date
            and not exists (
              select 1 from audit.execucoes g
              where g.modo = 'gravacao' and g.dia_negocio = e.dia_negocio
                and g.situacao::text in (${sql.join(
                  SITUACOES_GRAVADAS.map((s) => sql`${s}`),
                  sql`, `,
                )})
            )
          order by e.iniciada_em desc limit 1`,
    ),
  );
  if (!recusa) return undefined;
  return {
    execucaoId: recusa.id,
    dia: recusa.dia,
    recusadaEm: recusa.recusada_em,
    volumes: descreverVolumesForaDoNormal(recusa.anomalia),
  };
}

/** Por que um dia útil ficou sem gravação (#250). */
export type MotivoSemGravacao = "trava" | "volume" | "erro" | "em_andamento" | "nao_tentada";

/**
 * Um dia útil sem gravação concluída, entre a primeira gravação e o último dia que o motor tentou gravar (#250). O
 * extrato é a foto inteira do ERP: o movimento do dia entra na gravação seguinte, que o cobre. Sem ela, o dia ainda
 * espera. O painel não inventa a foto que falta: o dia aparece como lacuna, com o motivo.
 */
export interface DiaSemGravacao {
  dia: string;
  motivo: MotivoSemGravacao;
  /** A última tentativa de gravação do dia; nula quando ninguém tentou gravar. */
  execucaoId: string | null;
  /** O motivo numa frase. */
  detalhe: string;
  /** A gravação seguinte, que trouxe o movimento do dia; nula enquanto ela não existir. */
  cobertoPor: { dia: string; execucaoId: string } | null;
}

function motivoSemGravacao(codigo: number | null, situacao: string | null): MotivoSemGravacao {
  if (situacao === null) return "nao_tentada";
  if (codigo === 2) return "trava";
  if (codigo === 4) return "volume";
  if (situacao === "em_andamento") return "em_andamento";
  return "erro";
}

function detalheSemGravacao(motivo: MotivoSemGravacao, anomalia: unknown): string {
  switch (motivo) {
    case "trava":
      return "Recusado pelas travas: extrato velho ou filtrado (seção 4).";
    case "volume": {
      const volumes = descreverVolumesForaDoNormal(anomalia);
      return `Recusado pelo volume fora do normal, sem confirmação${volumes === "" ? "" : ` (${volumes})`}.`;
    }
    case "erro":
      return "A tentativa de gravação terminou com erro.";
    case "em_andamento":
      return "A gravação do dia ainda está em andamento.";
    case "nao_tentada":
      return "Nenhuma gravação foi tentada no dia.";
  }
}

/**
 * Os dias úteis (segunda a sexta, como o calendário da Orvalia) sem gravação concluída, do mais antigo ao mais
 * recente, entre a primeira gravação e o último dia que o motor tentou gravar (#250).
 */
export async function lerDiasSemGravacao(db: BancoDaAplicacao): Promise<DiaSemGravacao[]> {
  const gravadas = sql.join(
    SITUACOES_GRAVADAS.map((s) => sql`${s}`),
    sql`, `,
  );
  const dias = await comoOrvWeb(db, (tx) =>
    linhas<{
      dia: string;
      execucao_id: string | null;
      codigo_saida: number | null;
      situacao: string | null;
      anomalia: unknown;
      coberto_dia: string | null;
      coberto_id: string | null;
    }>(
      tx,
      sql`with gravadas as (
            select id, dia_negocio from audit.execucoes
            where modo = 'gravacao' and situacao::text in (${gravadas})
          ),
          dias as (
            select d::date as dia
            from generate_series(
              (select min(dia_negocio) from gravadas),
              (select max(dia_negocio) from audit.execucoes where modo = 'gravacao'),
              interval '1 day'
            ) d
            where extract(isodow from d) < 6
          )
          select dias.dia::text as dia, t.id::text as execucao_id, t.codigo_saida, t.situacao::text as situacao,
                 t.anomalia, c.dia_negocio::text as coberto_dia, c.id::text as coberto_id
          from dias
          left join lateral (
            select e.id, e.codigo_saida, e.situacao, e.anomalia from audit.execucoes e
            where e.modo = 'gravacao' and e.dia_negocio = dias.dia
            order by e.iniciada_em desc limit 1
          ) t on true
          left join lateral (
            select g.id, g.dia_negocio from gravadas g where g.dia_negocio > dias.dia
            order by g.dia_negocio limit 1
          ) c on true
          where not exists (select 1 from gravadas g where g.dia_negocio = dias.dia)
          order by dias.dia`,
    ),
  );
  return dias.map((d) => {
    const motivo = motivoSemGravacao(
      d.codigo_saida === null ? null : Number(d.codigo_saida),
      d.situacao,
    );
    return {
      dia: d.dia,
      motivo,
      execucaoId: d.execucao_id,
      detalhe: detalheSemGravacao(motivo, d.anomalia),
      cobertoPor:
        d.coberto_dia === null || d.coberto_id === null
          ? null
          : { dia: d.coberto_dia, execucaoId: d.coberto_id },
    };
  });
}
