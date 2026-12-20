import type { DefeitoDeLinha, DiaSimulado } from "@orvalia/synth";
import { simulacaoDeReferencia, type SimulacaoDeReferencia } from "@orvalia/synth/testing";
import { beforeAll, describe, expect, it } from "vitest";
import type { Problema } from "./contrato.ts";
import { ExtratoInvalido, lerExtrato, type ExtratoLido } from "./extrato.ts";
import { normalizarNome } from "@orvalia/db";

const CABECALHO =
  "PROTOCOLO;PARCEIRO;AREA;STATUS;VALOR;DATA_DEPOSITO;DATA_ENTRADA;DATA_EXTRATO;OBSERVACAO";
const linha = (protocolo: string, extra: Partial<Record<string, string>> = {}) =>
  [
    protocolo,
    extra.PARCEIRO ?? "TRANSLUZ CARGAS LTDA",
    extra.AREA ?? "TRIAGEM_FINANCEIRA",
    "ABERTO",
    "812,40",
    "03/02/2026",
    "05/02/2026",
    extra.DATA_EXTRATO ?? "05/02/2026",
    "",
  ].join(";");

describe("lerExtrato", () => {
  it("tipa as linhas e devolve o dia de negócio do arquivo", () => {
    const lido = lerExtrato(`${CABECALHO}\r\n${linha("RP-2026-0000001")}\r\n`);
    expect(lido.dataExtrato).toBe("2026-02-05");
    expect(lido.linhas).toEqual([
      {
        linha: 1,
        protocolo: "RP-2026-0000001",
        parceiro: "TRANSLUZ CARGAS LTDA",
        parceiroNormalizado: "TRANSLUZ CARGAS LTDA",
        area: "TRIAGEM_FINANCEIRA",
        status: "ABERTO",
        valorCentavos: 81240,
        dataDeposito: "2026-02-03",
        dataEntrada: "2026-02-05",
        problemas: [],
      },
    ]);
  });

  it("acha as colunas pelo nome, em qualquer ordem, e ignora as que não usa", () => {
    const colunas = CABECALHO.split(";").reverse();
    const valores = linha("RP-2026-0000001").split(";").reverse();
    const lido = lerExtrato(`${colunas.join(";")}\n${valores.join(";")}\n`);
    expect(lido.linhas[0]?.protocolo).toBe("RP-2026-0000001");
    expect(lido.linhas[0]?.valorCentavos).toBe(81240);
  });

  it("RN-01: a primeira ocorrência de um protocolo segue; as outras são repetidas", () => {
    const lido = lerExtrato(
      [
        CABECALHO,
        linha("RP-2026-0000001"),
        linha("RP-2026-0000002"),
        linha("RP-2026-0000001"),
        "",
      ].join("\r\n"),
    );
    expect(lido.linhas.map((l) => l.problemas)).toEqual([[], [], ["repetido"]]);
    expect(lido.problemas).toEqual({ repetido: 1 });
  });

  it("RN-08: linha com problema não some; o campo fica nulo", () => {
    const lido = lerExtrato(`${CABECALHO}\r\n${linha("RP-2026-0000001", { AREA: "" })}\r\n`);
    expect(lido.linhas).toHaveLength(1);
    expect(lido.linhas[0]).toMatchObject({ area: null, problemas: ["area_em_branco"] });
  });

  it.each([
    ["vazio", "", /vazio/],
    ["só o cabeçalho", `${CABECALHO}\r\n`, /vazio/],
    [
      "sem coluna obrigatória",
      "PROTOCOLO;AREA\r\nRP-2026-0000001;AUDITORIA\r\n",
      /Faltam colunas.*PARCEIRO/,
    ],
    [
      "linha com campos a menos",
      `${CABECALHO}\r\nRP-2026-0000001;X\r\n`,
      /linha 2 do arquivo tem 2 campos/,
    ],
    [
      "linha com campos a menos, contada no arquivo depois de uma observação com quebra de linha",
      `${CABECALHO}\r\n${linha("RP-2026-0000001")}"um\r\ndois"\r\n\r\nRP-2026-0000002;X\r\n`,
      /linha 5 do arquivo tem 2 campos/,
    ],
    [
      "mais de um dia de negócio",
      `${CABECALHO}\r\n${linha("RP-2026-0000001")}\r\n${linha("RP-2026-0000002", { DATA_EXTRATO: "04/02/2026" })}\r\n`,
      /mistura 2 valores/,
    ],
    [
      "dia de negócio inválido",
      `${CABECALHO}\r\n${linha("RP-2026-0000001", { DATA_EXTRATO: "x" })}\r\n`,
      /DATA_EXTRATO inválida/,
    ],
    ["aspas sem fechar", `${CABECALHO}\r\n${linha("RP-2026-0000001")}"\r\n`, /Aspas sem fechar/],
  ])("recusa o arquivo %s", (_caso, texto, erro) => {
    expect(() => lerExtrato(texto)).toThrow(ExtratoInvalido);
    expect(() => lerExtrato(texto)).toThrow(erro);
  });

  it("RN-08: linha em branco no fim ou no meio do arquivo não derruba o extrato (#114)", () => {
    for (const texto of [
      `${CABECALHO}\r\n${linha("RP-2026-0000001")}\r\n\r\n`,
      `${CABECALHO}\n${linha("RP-2026-0000001")}\n\n${linha("RP-2026-0000002")}\n`,
    ]) {
      const lido = lerExtrato(texto);
      expect(lido.linhas.every((l) => l.problemas.length === 0)).toBe(true);
      expect(lido.linhas.map((l) => l.linha)).toEqual(
        lido.linhas.map((_, i) => i + 1), // a linha de dados segue contando registros, como no raw
      );
    }
  });

  it("RN-08: aspa solta no nome do parceiro segue como texto, sem derrubar o extrato (#114)", () => {
    const lido = lerExtrato(
      `${CABECALHO}\r\n${linha("RP-2026-0000001", { PARCEIRO: 'TUBOS 5" LTDA' })}\r\n${linha("RP-2026-0000002")}\r\n`,
    );
    expect(lido.linhas.map((l) => [l.parceiro, l.problemas])).toEqual([
      ['TUBOS 5" LTDA', []],
      ["TRANSLUZ CARGAS LTDA", []],
    ]);
  });
});

/** Como cada defeito do gerador deve aparecer na leitura. O `ano_futuro` é uma data válida: problema do funil. */
const PROBLEMA_DO_DEFEITO: Record<DefeitoDeLinha, Problema | null> = {
  repetido: "repetido",
  data_invalida: "data_deposito_invalida",
  valor_ilegivel: "valor_ilegivel",
  area_em_branco: "area_em_branco",
  status_em_branco: "status_em_branco",
  ano_futuro: null,
};

describe("contra o gabarito do gerador (semente 42)", () => {
  const TIMEOUT_MS = 120_000;
  let ref: SimulacaoDeReferencia;
  let nomeOficial: Map<string, string>;
  const dias: { simulado: DiaSimulado; lido: ExtratoLido }[] = [];

  beforeAll(async () => {
    ref = await simulacaoDeReferencia(5);
    nomeOficial = new Map(
      [...ref.mundo.carteira, ...ref.mundo.fora].map((p) => [p.codigo, p.nome]),
    );
    for (const simulado of ref.dias) dias.push({ simulado, lido: lerExtrato(simulado.csv) });
  }, TIMEOUT_MS);

  it("lê o dia de negócio e todas as linhas de cada extrato", () => {
    for (const { simulado, lido } of dias) {
      expect(lido.dataExtrato).toBe(simulado.dia);
      expect(lido.linhas).toHaveLength(simulado.gabarito.linhas);
    }
  });

  it(
    "RN-08: acha exatamente os defeitos que o gerador pôs, na linha certa, e nenhum outro",
    () => {
      for (const { simulado, lido } of dias) {
        const esperados = simulado.gabarito.defeitos.flatMap((d) => {
          const problema = PROBLEMA_DO_DEFEITO[d.defeito];
          return problema === null ? [] : [`${d.linha} ${problema}`];
        });
        const achados = lido.linhas.flatMap((l) => l.problemas.map((p) => `${l.linha} ${p}`));
        expect(achados.sort(), simulado.dia).toEqual(esperados.sort());
      }
    },
    TIMEOUT_MS,
  );

  it(
    "RN-01: o nome digitado de outro jeito normaliza igual ao nome oficial do parceiro",
    () => {
      const divergentes = dias.flatMap(({ lido }) =>
        lido.linhas.flatMap((l) => {
          const oficial = nomeOficial.get(ref.parceiroDe.get(l.protocolo ?? "") ?? "") ?? "";
          return l.parceiroNormalizado === normalizarNome(oficial) ? [] : [l.parceiro];
        }),
      );
      expect(divergentes).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it("RN-11: dois parceiros diferentes do mundo nunca normalizam para o mesmo nome", () => {
    const normalizados = [...nomeOficial.values()].map(normalizarNome);
    expect(new Set(normalizados).size).toBe(normalizados.length);
  });
});
