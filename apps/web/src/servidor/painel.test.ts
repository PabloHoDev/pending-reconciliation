import { schema } from "@orvalia/db";
import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste, TIMEOUT_BANCO_MS } from "@orvalia/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { montarCenario } from "./cenario-de-teste.ts";
import { consultarPainel, type DadosDoPainel } from "./painel.ts";

/**
 * O painel (#127) conferido número a número contra consultas diretas nas tabelas de origem (`crp.protocolos` e
 * `audit.*`), sem passar pelas views do `analytics` que ele lê. As gravações são montadas à mão, com o JSON que o
 * motor grava, para ter anomalia e previsão sem simular 20 dias.
 */

let conexao: ConexaoPGlite;
let painel: DadosDoPainel;
const ids: Record<string, string> = {};

const consultar = async <T = Record<string, unknown>>(texto: string, params: unknown[] = []) =>
  (await conexao.client.query<T>(texto, params)).rows;

/** O percentil contínuo do Postgres (`percentile_cont`), calculado aqui, longe do SQL das views. */
function percentil(valores: number[], fracao: number): number {
  const ordenados = [...valores].sort((a, b) => a - b);
  const posicao = fracao * (ordenados.length - 1);
  const abaixo = Math.floor(posicao);
  const acima = Math.ceil(posicao);
  const de = ordenados[abaixo] as number;
  const ate = ordenados[acima] as number;
  return de + (ate - de) * (posicao - abaixo);
}

const metrica = (volume: number, anomalo: boolean) => ({
  volume,
  porDiaUtil: volume,
  mediana: 3,
  mad: 1,
  score: anomalo ? 5.4 : 0.2,
  limiteInferior: 0,
  limiteSuperior: 8.2,
  anomalo,
});

async function registrarExecucao(
  rotulo: string,
  valores: {
    dia: string;
    modo: "gravacao" | "simulacao";
    situacao: string;
    funil?: Record<string, number>;
    novos?: number;
    abertos?: Record<string, number>;
    pontos?: unknown[];
  },
) {
  const [linha] = await consultar<{ id: string }>(
    `insert into audit.execucoes (dia_negocio, modo, situacao, versao_motor, versao_regras, anomalia, backlog)
     values ($1, $2, $3, 'teste', 'teste', $4, $5) returning id`,
    [
      valores.dia,
      valores.modo,
      valores.situacao,
      valores.novos === undefined
        ? null
        : {
            historico: 10,
            anomala: valores.novos > 8,
            metricas: {
              novos: metrica(valores.novos, valores.novos > 8),
              atualizados: metrica(4, false),
              concluidos: metrica(1, false),
              para_devolucao: metrica(0, false),
            },
          },
      valores.abertos === undefined
        ? null
        : { modelo: "ingênuo", abertos: valores.abertos, pontos: valores.pontos ?? [] },
    ],
  );
  ids[rotulo] = linha!.id;
  for (const [resultado, linhas] of Object.entries(valores.funil ?? {})) {
    await consultar(
      "insert into audit.funil (execucao_id, resultado, linhas) values ($1, $2, $3)",
      [linha!.id, resultado, linhas],
    );
  }
}

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
  const parceiroDe = await montarCenario(conexao);
  const r03 = { regiao: "R03", praca: "Cidade Três", parceiroId: parceiroDe.R03! };
  const r05 = { regiao: "R05", praca: "Cidade Cinco", parceiroId: parceiroDe.R05! };
  const aberto = {
    base: "2026" as const,
    area: "RELACIONAMENTO_PARCEIRO" as const,
    status: "ABERTO" as const,
    dataDeposito: "2026-01-02",
  };
  await conexao.db.insert(schema.protocolos).values([
    { ...aberto, ...r03, protocolo: "RP-A", valor: "100.00", dataInicio: "2026-02-20" },
    { ...aberto, ...r03, protocolo: "RP-B", valor: "250.50", dataInicio: "2025-12-01" },
    { ...aberto, ...r05, protocolo: "RP-D", valor: "40.00", dataInicio: "2026-01-20" },
    { ...aberto, ...r03, protocolo: "RP-E", valor: "10.00", dataInicio: "2026-03-02" },
    { ...aberto, ...r05, protocolo: "RP-F", valor: "5.25", dataInicio: "2026-03-03" },
    {
      ...aberto,
      ...r03,
      protocolo: "RP-ARQUIVADO",
      valor: "999.00",
      dataInicio: "2026-01-05",
      destino: "arquivo",
      area: "CONTAS_A_PAGAR",
      dataConclusao: "2026-03-03",
    },
  ]);
  await registrarExecucao("sexta", {
    dia: "2026-02-27",
    modo: "gravacao",
    situacao: "gravada",
    funil: { novo: 2, ja_acompanhado: 30, backlog: 4 },
    novos: 2,
    abertos: { R03: 2, R05: 1 },
  });
  await registrarExecucao("terca", {
    dia: "2026-03-03",
    modo: "gravacao",
    situacao: "gravada_com_pendencia_painel",
    funil: { novo: 12, ja_acompanhado: 31, parceiro_fora_da_carteira: 6, repetido: 1 },
    novos: 12,
    abertos: { R03: 3, R05: 2 },
    pontos: [
      { regiao: "TOTAL", horizonte: 2, dia: "2026-03-05", previsto: 5, erroMedio: 0.8 },
      { regiao: "TOTAL", horizonte: 1, dia: "2026-03-04", previsto: 5, erroMedio: 0.4 },
      { regiao: "R03", horizonte: 1, dia: "2026-03-04", previsto: 3, erroMedio: null },
    ],
  });
  // Nem simulação nem gravação recusada entram no painel.
  await registrarExecucao("simulacao", {
    dia: "2026-03-04",
    modo: "simulacao",
    situacao: "simulada",
    funil: { novo: 99 },
    novos: 99,
    abertos: { R03: 99 },
  });
  await registrarExecucao("recusada", {
    dia: "2026-03-04",
    modo: "gravacao",
    situacao: "recusada",
    funil: { novo: 77 },
  });
  for (const { nome } of await consultar<{ nome: string }>(
    "select 'analytics.' || matviewname as nome from pg_matviews where schemaname = 'analytics'",
  )) {
    await conexao.client.query(`refresh materialized view ${nome}`);
  }
  painel = await consultarPainel(conexao.db);
}, TIMEOUT_BANCO_MS);

afterAll(() => conexao?.fechar());

describe("painel conferido contra as tabelas de origem (#127)", () => {
  it("abertos e valor: os protocolos no acompanhamento", async () => {
    const [direto] = await consultar<{ n: number; valor: string }>(
      "select count(*)::int as n, sum(valor)::text as valor from crp.protocolos where destino = 'acompanhamento'",
    );
    expect(painel.indicadores.abertos).toBe(direto!.n);
    expect(painel.indicadores.valorAberto).toBeCloseTo(Number(direto!.valor), 2);
    expect(painel.indicadores.abertos).toBe(5);
  });

  it("aging p50 e p90: idade até o último dia gravado, não até hoje", async () => {
    const idades = (
      await consultar<{ idade: number }>(
        `select (date '2026-03-03' - data_inicio)::int as idade
         from crp.protocolos where destino = 'acompanhamento'`,
      )
    ).map((r) => r.idade);
    expect(painel.indicadores.idadeP50).toBeCloseTo(percentil(idades, 0.5), 6);
    expect(painel.indicadores.idadeP90).toBeCloseTo(percentil(idades, 0.9), 6);
  });

  it("semana: entradas, concluídos e a taxa de conclusão da última semana gravada", async () => {
    const [direto] = await consultar<{ entradas: number; conclusoes: number }>(
      `select count(*) filter (where data_inicio >= '2026-03-02' and data_inicio < '2026-03-09')::int as entradas,
              count(*) filter (where data_conclusao >= '2026-03-02' and data_conclusao < '2026-03-09')::int
                as conclusoes
       from crp.protocolos`,
    );
    expect(painel.indicadores).toMatchObject({
      semana: "2026-03-02",
      entradasNaSemana: direto!.entradas,
      concluidosNaSemana: direto!.conclusoes,
    });
    expect(painel.indicadores.taxaDeConclusao).toBeCloseTo(
      direto!.conclusoes / direto!.entradas,
      6,
    );
    expect(direto).toEqual({ entradas: 2, conclusoes: 1 });
  });

  it("funil: o do último dia gravado, com todos os motivos da RN-01 na ordem e zero nos que não barraram", async () => {
    const direto = await consultar<{ resultado: string; linhas: number }>(
      "select resultado::text, linhas from audit.funil where execucao_id = $1 and linhas > 0 order by resultado",
      [ids.terca],
    );
    expect(painel.funil).toMatchObject({ dia: "2026-03-03", execucaoId: ids.terca, total: 50 });
    expect(
      painel
        .funil!.etapas.filter((e) => e.linhas > 0)
        .sort((a, b) => a.resultado.localeCompare(b.resultado)),
    ).toEqual(direto.sort((a, b) => a.resultado.localeCompare(b.resultado)));
    expect(painel.funil!.etapas.at(-1)).toEqual({ resultado: "novo", linhas: 12 });
    expect(painel.funil!.etapas[0]).toEqual({ resultado: "parceiro_fora_da_carteira", linhas: 6 });
  });

  it("volume: cada métrica de cada gravação, com a anomalia que o motor marcou, e a execução de origem", async () => {
    const direto = await consultar<{ dia: string; id: string; volume: number; anomalo: boolean }>(
      `select dia_negocio::text as dia, id::text,
              (anomalia #>> '{metricas,novos,volume}')::int as volume,
              (anomalia #>> '{metricas,novos,anomalo}')::boolean as anomalo
       from audit.execucoes
       where modo = 'gravacao' and situacao in ('gravada', 'gravada_com_pendencia_painel') order by 1`,
    );
    const novos = painel.volume.filter((p) => p.metrica === "novos");
    expect(
      novos.map((p) => ({ dia: p.dia, id: p.execucaoId, volume: p.volume, anomalo: p.anomalo })),
    ).toEqual(direto);
    expect(painel.volume).toHaveLength(direto.length * 4);
    expect(painel.volume.filter((p) => p.anomalo)).toEqual([
      expect.objectContaining({
        dia: "2026-03-03",
        execucaoId: ids.terca,
        metrica: "novos",
        score: 5.4,
      }),
    ]);
  });

  it("backlog por região e total por dia: a foto do motor em cada gravação", async () => {
    const direto = await consultar<{ dia: string; abertos: number }>(
      `select dia_negocio::text as dia, sum(a.value::int)::int as abertos
       from audit.execucoes, jsonb_each_text(backlog -> 'abertos') a
       where modo = 'gravacao' and situacao in ('gravada', 'gravada_com_pendencia_painel')
       group by 1 order by 1`,
    );
    expect(painel.backlog).toEqual(direto);
    expect(painel.backlogPorRegiao).toEqual([
      { regiao: "R03", abertos: 3 },
      { regiao: "R05", abertos: 2 },
    ]);
  });

  it("throughput: entradas e conclusões por semana gravada", async () => {
    const direto = await consultar<{ semana: string; entradas: number; conclusoes: number }>(
      `select s.semana::text as semana,
              (select count(*) from crp.protocolos where date_trunc('week', data_inicio)::date = s.semana)::int
                as entradas,
              (select count(*) from crp.protocolos where date_trunc('week', data_conclusao)::date = s.semana)::int
                as conclusoes
       from (select distinct date_trunc('week', dia_negocio)::date as semana from audit.execucoes
             where modo = 'gravacao' and situacao in ('gravada', 'gravada_com_pendencia_painel')) s
       order by 1`,
    );
    expect(painel.throughput).toEqual(direto);
  });

  it("RN-10: avisa quando a última gravação ficou com o refresh do painel pendente", () => {
    expect(painel.pendenciaDoPainel).toBe(true);
  });

  it("RN-10: avisa também quando a gravação terminou sem o refresh, e para de avisar depois dele (#104)", async () => {
    const mudar = (situacao: string, em: string | null) =>
      conexao.client.query(
        "update audit.execucoes set situacao = $2, painel_atualizado_em = $3 where id = $1",
        [ids.terca, situacao, em],
      );
    try {
      await mudar("gravada", null);
      expect((await consultarPainel(conexao.db)).pendenciaDoPainel).toBe(true);
      await mudar("gravada", "2026-03-03T12:00:00Z");
      expect((await consultarPainel(conexao.db)).pendenciaDoPainel).toBe(false);
    } finally {
      await mudar("gravada_com_pendencia_painel", null);
    }
  });

  it("previsão: só o total, da última gravação, em ordem de horizonte", () => {
    expect(painel.previsao).toEqual({
      modelo: "ingênuo",
      pontos: [
        { dia: "2026-03-04", horizonte: 1, previsto: 5, erroMedio: 0.4 },
        { dia: "2026-03-05", horizonte: 2, previsto: 5, erroMedio: 0.8 },
      ],
    });
  });
});

describe("painel sem gravação", () => {
  it(
    "devolve zeros e listas vazias, sem quebrar",
    async () => {
      const vazio = await criarBancoDeTeste();
      try {
        const dados = await consultarPainel(vazio.db);
        expect(dados).toMatchObject({
          pendenciaDoPainel: false,
          indicadores: { abertos: 0, semana: null, taxaDeConclusao: null, idadeP50: null },
          funil: null,
          backlogPorRegiao: [],
          volume: [],
          throughput: [],
          backlog: [],
          previsao: { modelo: null, pontos: [] },
        });
      } finally {
        await vazio.fechar();
      }
    },
    TIMEOUT_BANCO_MS,
  );
});
