import { ESTAGIO_DEVOLVIDO, schema } from "@orvalia/db";
import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste, TIMEOUT_BANCO_MS } from "@orvalia/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SEM_ESTAGIO, type FiltrosDoAcompanhamento } from "../lib/filtros-do-acompanhamento.ts";
import { lerPaginacao } from "../lib/paginacao.ts";
import { analistasAtivos, consultarAcompanhamento, origemDosDados } from "./acompanhamento.ts";
import { fixarDiaDeReferencia, montarCenario } from "./cenario-de-teste.ts";

let conexao: ConexaoPGlite;

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
  const parceiroDe = await montarCenario(conexao);
  const r03 = { regiao: "R03", praca: "Cidade Três", parceiroId: parceiroDe.R03! };
  const r05 = { regiao: "R05", praca: "Cidade Cinco", parceiroId: parceiroDe.R05! };
  const aberto = {
    base: "2026" as const,
    area: "RELACIONAMENTO_PARCEIRO" as const,
    status: "ABERTO" as const,
    valor: "100.00",
    dataDeposito: "2026-01-02",
  };
  await conexao.db.insert(schema.protocolos).values([
    { ...aberto, ...r03, protocolo: "RP-A", dataInicio: "2026-02-20" },
    {
      ...aberto,
      ...r03,
      protocolo: "RP-B",
      base: "2024_2025",
      dataDeposito: "2025-11-28",
      dataInicio: "2025-12-01",
      area: "AUDITORIA",
      estagioHub: ESTAGIO_DEVOLVIDO,
    },
    {
      ...aberto,
      ...r03,
      protocolo: "RP-ARQUIVADO",
      dataInicio: "2026-01-05",
      destino: "arquivo",
      area: "CONTAS_A_PAGAR",
      dataConclusao: "2026-02-10",
    },
    {
      ...aberto,
      ...r05,
      protocolo: "RP-D",
      dataInicio: "2026-01-20",
      estagioCentral: "EM ANÁLISE",
    },
  ]);
  // Dia de referência 02/03/2026: A tem 10 dias, B tem 91 e D tem 41.
  await fixarDiaDeReferencia(conexao, "RP-A");
}, TIMEOUT_BANCO_MS);

afterAll(() => conexao?.fechar());

const PRIMEIRA = lerPaginacao({});

async function consultar(filtros: FiltrosDoAcompanhamento, paginacao = PRIMEIRA) {
  const pagina = await consultarAcompanhamento(conexao.db, filtros, paginacao);
  return {
    protocolos: pagina.linhas.map((l) => l.protocolo),
    total: pagina.total,
    porRegiao: pagina.porRegiao,
  };
}

describe("consulta do acompanhamento (#126)", () => {
  it("a guia traz só o acompanhamento da região, dos mais antigos para os mais novos, com o total de cada guia", async () => {
    expect(await consultar({ regiao: "R03" })).toEqual({
      protocolos: ["RP-B", "RP-A"],
      total: 2,
      porRegiao: { R03: 2, R05: 1 },
    });
    const [b] = (await consultarAcompanhamento(conexao.db, { regiao: "R03" }, PRIMEIRA)).linhas;
    expect(b).toMatchObject({
      parceiro: "TRANSLUZ CARGAS LTDA",
      fase: "EM_AUDITORIA",
      valor: 100,
      idadeDias: 91,
      estagioHub: ESTAGIO_DEVOLVIDO,
      versao: 1,
    });
  });

  it("filtra por fase, idade e estágio, e o número das guias segue os filtros", async () => {
    expect(await consultar({ regiao: "R03", fase: "EM_AUDITORIA" })).toMatchObject({
      protocolos: ["RP-B"],
      porRegiao: { R03: 1 },
    });
    expect(await consultar({ regiao: "R03", idade: "acima-de-90" })).toMatchObject({
      protocolos: ["RP-B"],
    });
    expect(await consultar({ regiao: "R05", idade: "31-60" })).toMatchObject({
      protocolos: ["RP-D"],
      porRegiao: { R05: 1 },
    });
    expect(await consultar({ regiao: "R03", idade: "ate-30" })).toMatchObject({
      protocolos: ["RP-A"],
    });
    expect(await consultar({ regiao: "R03", estagio: ESTAGIO_DEVOLVIDO })).toMatchObject({
      protocolos: ["RP-B"],
    });
    // O estágio vale para as duas equipes; "sem estágio" quer dizer nenhum dos dois.
    expect(await consultar({ regiao: "R05", estagio: "EM ANÁLISE" })).toMatchObject({
      protocolos: ["RP-D"],
    });
    expect(await consultar({ regiao: "R03", estagio: SEM_ESTAGIO })).toEqual({
      protocolos: ["RP-A"],
      total: 1,
      porRegiao: { R03: 1 },
    });
  });

  it("a busca por parceiro ignora maiúsculas, e % e _ valem como letra", async () => {
    expect(await consultar({ regiao: "R03", parceiro: "translu" })).toMatchObject({
      protocolos: ["RP-B", "RP-A"],
    });
    expect(await consultar({ regiao: "R05", parceiro: "a_50%" })).toMatchObject({
      porRegiao: { R05: 1 },
    });
    expect(await consultar({ regiao: "R03", parceiro: "%" })).toMatchObject({
      porRegiao: { R05: 1 },
      total: 0,
    });
  });

  it("pagina no banco", async () => {
    expect(
      await consultar({ regiao: "R03" }, { pagina: 2, tamanho: 25, deslocamento: 1 }),
    ).toMatchObject({ protocolos: ["RP-A"], total: 2 });
  });

  it("RN-09: a lista de analistas é a da equipe ativa e, no hub, da região", async () => {
    expect(await analistasAtivos(conexao.db, "hub", "R03")).toEqual(["Hub Três"]);
    expect(await analistasAtivos(conexao.db, "central", "R03")).toEqual(["Central Um"]);
  });

  it("antes da primeira gravação, a origem dos dados diz que não há dia gravado", async () => {
    expect(await origemDosDados(conexao.db)).toEqual({ diaDeNegocio: null, execucao: null });
  });
});
