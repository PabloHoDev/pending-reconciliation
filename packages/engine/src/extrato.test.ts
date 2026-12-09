import { criarSimulacao, gerarMundo, type DefeitoDeLinha, type DiaSimulado } from "@orvalia/synth";
import { beforeAll, describe, expect, it } from "vitest";
import type { Problema } from "./contrato.ts";
import { ExtratoInvalido, lerExtrato, type ExtratoLido } from "./extrato.ts";
import { normalizarNome } from "./normalizar.ts";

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
    ["linha com campos a menos", `${CABECALHO}\r\nRP-2026-0000001;X\r\n`, /linha 1 tem 2 campos/],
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
  const mundo = gerarMundo(42);
  const nomeOficial = new Map([...mundo.carteira, ...mundo.fora].map((p) => [p.codigo, p.nome]));
  const dias: { simulado: DiaSimulado; lido: ExtratoLido; parceiros: Map<string, string> }[] = [];

  beforeAll(() => {
    const sim = criarSimulacao(mundo, "2026-01-05");
    for (let i = 0; i < 5; i++) {
      const simulado = sim.avancar();
      const parceiros = new Map(
        [...sim.erp.repasses.values()].map((r) => [r.protocolo, r.parceiro]),
      );
      dias.push({ simulado, lido: lerExtrato(simulado.csv), parceiros });
    }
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
      const divergentes = dias.flatMap(({ lido, parceiros }) =>
        lido.linhas.flatMap((l) => {
          const oficial = nomeOficial.get(parceiros.get(l.protocolo ?? "") ?? "") ?? "";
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
