import { RESULTADOS_DO_FUNIL, type ResultadoDoFunil, type TransacaoDaCrp } from "@orvalia/db";
import { METRICAS_DE_VOLUME, TOTAL, type MetricaDeVolume } from "@orvalia/engine";
import { sql, type SQL } from "drizzle-orm";
import { PAPEL_DA_APLICACAO, type BancoDaAplicacao } from "./autorizacao.ts";

/**
 * As consultas do painel (#127). O painel lê só o schema `analytics` (RN-10): as views materializadas que o motor
 * atualiza depois de cada gravação, a `consolidada` e o `funil_gravacoes`. Do `audit.execucoes` sai só a situação da
 * última gravação, para avisar o refresh pendente, como a origem dos dados das outras telas. Tudo numa transação só,
 * como `orv_web`, para os números saírem do mesmo instante.
 *
 * O SQL converte cada coluna para um tipo que os dois drivers (PGlite e `pg`) devolvem igual: datas em texto
 * (`AAAA-MM-DD`), contagens em `int` e medidas em `float8`.
 */

export interface IndicadoresDoPainel {
  /** Protocolos no acompanhamento, agora. */
  abertos: number;
  /** A soma do valor deles, em reais. */
  valorAberto: number;
  /** Idade (dias corridos até o dia de referência) dos protocolos no acompanhamento: mediana e percentil 90. */
  idadeP50: number | null;
  idadeP90: number | null;
  /** A última semana gravada (a segunda-feira); nula antes da primeira gravação. */
  semana: string | null;
  entradasNaSemana: number;
  concluidosNaSemana: number;
  /** Conclusões por entrada na semana: acima de 1, o acompanhamento encolheu. Nula sem entrada na semana. */
  taxaDeConclusao: number | null;
}

export interface EtapaDoFunil {
  resultado: ResultadoDoFunil;
  linhas: number;
}

export interface FunilDoDia {
  dia: string;
  execucaoId: string;
  /** As linhas tipadas do extrato, a soma de todos os resultados. */
  total: number;
  /** Um resultado por motivo, na ordem dos filtros da RN-01, com zero nos que não barraram nada. */
  etapas: EtapaDoFunil[];
}

export interface PontoDeVolume {
  dia: string;
  execucaoId: string;
  metrica: MetricaDeVolume;
  volume: number;
  porDiaUtil: number;
  mediana: number | null;
  limiteInferior: number | null;
  limiteSuperior: number | null;
  score: number | null;
  anomalo: boolean;
}

export interface SemanaDeThroughput {
  semana: string;
  entradas: number;
  conclusoes: number;
}

export interface PontoDeBacklog {
  dia: string;
  abertos: number;
}

export interface PontoPrevisto {
  dia: string;
  horizonte: number;
  previsto: number;
  erroMedio: number | null;
}

export interface DadosDoPainel {
  /**
   * A última gravação terminou com o refresh do painel pendente (RN-10): as views materializadas ainda mostram o dia
   * anterior, até a gravação seguinte recalcular tudo.
   */
  pendenciaDoPainel: boolean;
  indicadores: IndicadoresDoPainel;
  funil: FunilDoDia | null;
  /** Protocolos no acompanhamento por região no fim do último dia gravado, do maior para o menor. */
  backlogPorRegiao: { regiao: string; abertos: number }[];
  volume: PontoDeVolume[];
  throughput: SemanaDeThroughput[];
  /** O total no acompanhamento no fim de cada dia gravado. */
  backlog: PontoDeBacklog[];
  /** A previsão do total feita na última gravação; vazia enquanto não houver histórico (ADR-0010). */
  previsao: { modelo: string | null; pontos: PontoPrevisto[] };
}

const nulo = (valor: number | null | undefined): number | null =>
  valor === null || valor === undefined ? null : Number(valor);

async function linhas<T>(tx: TransacaoDaCrp, consulta: SQL): Promise<T[]> {
  const { rows } = await tx.execute(consulta);
  return rows as T[];
}

async function lerIndicadores(tx: TransacaoDaCrp): Promise<IndicadoresDoPainel> {
  const [acompanhamento] = await linhas<{
    abertos: number;
    valor: number | null;
    p50: number | null;
    p90: number | null;
  }>(
    tx,
    sql`select count(*)::int as abertos, sum(valor)::float8 as valor,
          percentile_cont(0.5) within group (order by idade_dias)::float8 as p50,
          percentile_cont(0.9) within group (order by idade_dias)::float8 as p90
        from analytics.consolidada where destino = 'acompanhamento'`,
  );
  const [semana] = await linhas<{ semana: string; entradas: number; conclusoes: number }>(
    tx,
    sql`select semana::text as semana, sum(entradas)::int as entradas, sum(conclusoes)::int as conclusoes
        from analytics.mv_throughput_semanal
        group by semana order by semana desc limit 1`,
  );
  const entradas = semana?.entradas ?? 0;
  const conclusoes = semana?.conclusoes ?? 0;
  return {
    abertos: acompanhamento?.abertos ?? 0,
    valorAberto: Number(acompanhamento?.valor ?? 0),
    idadeP50: nulo(acompanhamento?.p50),
    idadeP90: nulo(acompanhamento?.p90),
    semana: semana?.semana ?? null,
    entradasNaSemana: entradas,
    concluidosNaSemana: conclusoes,
    taxaDeConclusao: entradas > 0 ? conclusoes / entradas : null,
  };
}

async function lerFunil(tx: TransacaoDaCrp): Promise<FunilDoDia | null> {
  const resultados = await linhas<{
    execucao_id: string;
    dia: string;
    resultado: ResultadoDoFunil;
    linhas: number;
  }>(
    tx,
    sql`select execucao_id::text, dia_negocio::text as dia, resultado::text as resultado, linhas::int as linhas
        from analytics.funil_gravacoes
        where dia_negocio = (select max(dia_negocio) from analytics.funil_gravacoes)`,
  );
  const [primeira] = resultados;
  if (primeira === undefined) return null;
  const etapas = RESULTADOS_DO_FUNIL.map((resultado) => ({
    resultado,
    linhas: resultados.find((r) => r.resultado === resultado)?.linhas ?? 0,
  }));
  return {
    dia: primeira.dia,
    execucaoId: primeira.execucao_id,
    total: etapas.reduce((soma, e) => soma + e.linhas, 0),
    etapas,
  };
}

const METRICAS = Object.keys(METRICAS_DE_VOLUME) as MetricaDeVolume[];

async function lerVolume(tx: TransacaoDaCrp): Promise<PontoDeVolume[]> {
  const pontos = await linhas<{
    dia: string;
    execucao_id: string;
    metrica: string;
    volume: number;
    por_dia_util: number;
    mediana: number | null;
    limite_inferior: number | null;
    limite_superior: number | null;
    score: number | null;
    anomalo: boolean;
  }>(
    tx,
    sql`select dia_negocio::text as dia, execucao_id::text, metrica, volume::int as volume,
          por_dia_util::float8 as por_dia_util, mediana::float8 as mediana,
          limite_inferior::float8 as limite_inferior, limite_superior::float8 as limite_superior,
          score::float8 as score, coalesce(anomalo, false) as anomalo
        from analytics.mv_volume_execucoes order by dia_negocio, metrica`,
  );
  return pontos
    .filter((p): p is typeof p & { metrica: MetricaDeVolume } =>
      METRICAS.includes(p.metrica as MetricaDeVolume),
    )
    .map((p) => ({
      dia: p.dia,
      execucaoId: p.execucao_id,
      metrica: p.metrica,
      volume: p.volume,
      porDiaUtil: Number(p.por_dia_util),
      mediana: nulo(p.mediana),
      limiteInferior: nulo(p.limite_inferior),
      limiteSuperior: nulo(p.limite_superior),
      score: nulo(p.score),
      anomalo: p.anomalo,
    }));
}

export async function consultarPainel(db: BancoDaAplicacao): Promise<DadosDoPainel> {
  return db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DA_APLICACAO}`));
    const [ultima] = await linhas<{ pendente: boolean }>(
      tx,
      sql`select painel_atualizado_em is null as pendente from audit.execucoes
          where modo = 'gravacao' and situacao in ('gravada', 'gravada_com_pendencia_painel')
          order by dia_negocio desc limit 1`,
    );
    const indicadores = await lerIndicadores(tx);
    const funil = await lerFunil(tx);
    const backlogPorRegiao = await linhas<{ regiao: string; abertos: number }>(
      tx,
      sql`select regiao, abertos::int as abertos from analytics.mv_backlog_diario
          where dia_negocio = (select max(dia_negocio) from analytics.mv_backlog_diario)
          order by abertos desc, regiao`,
    );
    const volume = await lerVolume(tx);
    const throughput = await linhas<SemanaDeThroughput>(
      tx,
      sql`select semana::text as semana, sum(entradas)::int as entradas, sum(conclusoes)::int as conclusoes
          from analytics.mv_throughput_semanal group by semana order by semana`,
    );
    const backlog = await linhas<PontoDeBacklog>(
      tx,
      sql`select dia_negocio::text as dia, sum(abertos)::int as abertos
          from analytics.mv_backlog_diario group by dia_negocio order by dia_negocio`,
    );
    const previstos = await linhas<{
      dia: string;
      horizonte: number;
      previsto: number;
      erro_medio: number | null;
      modelo: string | null;
    }>(
      tx,
      sql`select dia_previsto::text as dia, horizonte, previsto::float8 as previsto,
            erro_medio::float8 as erro_medio, modelo
          from analytics.mv_previsao_backlog where regiao = ${TOTAL} order by horizonte`,
    );
    return {
      pendenciaDoPainel: ultima?.pendente ?? false,
      indicadores,
      funil,
      backlogPorRegiao,
      volume,
      throughput,
      backlog,
      previsao: {
        modelo: previstos[0]?.modelo ?? null,
        pontos: previstos.map((p) => ({
          dia: p.dia,
          horizonte: p.horizonte,
          previsto: Number(p.previsto),
          erroMedio: nulo(p.erro_medio),
        })),
      },
    };
  });
}
