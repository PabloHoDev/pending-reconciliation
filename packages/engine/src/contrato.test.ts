import { describe, expect, it } from "vitest";
import {
  CAMPOS_DO_CONTRATO,
  dataBrParaIso,
  tiparCampos,
  VALOR_MAXIMO_CENTAVOS,
  valorBrParaCentavos,
} from "./contrato.ts";

const valida = {
  PROTOCOLO: "RP-2026-0481273",
  PARCEIRO: "TRANSLUZ CARGAS LTDA",
  AREA: "TRIAGEM_FINANCEIRA",
  STATUS: "ABERTO",
  VALOR: "1.234,56",
  DATA_DEPOSITO: "03/02/2026",
  DATA_ENTRADA: "05/02/2026",
};

describe("conversões do formato brasileiro", () => {
  it.each([
    ["03/02/2026", "2026-02-03"],
    ["29/02/2028", "2028-02-29"],
    ["29/02/2026", null],
    ["31/02/2026", null],
    ["2026-02-03", null],
    ["3/2/26", null],
    ["", null],
  ])("data %j → %j", (texto, iso) => {
    expect(dataBrParaIso(texto)).toBe(iso);
  });

  it.each([
    ["1.234,56", 123456],
    ["812,40", 81240],
    ["0,05", 5],
    ["1234567,00", 123456700],
    ["-25,50", -2550],
    ["1.234,5,6", null],
    ["#VALOR!", null],
    ["R$ 1.234,56", null],
    ["12.34.56", null],
    ["1234,5", null],
    ["", null],
  ])("valor %j → %j centavos", (texto, centavos) => {
    expect(valorBrParaCentavos(texto)).toBe(centavos);
  });
});

describe("contrato da linha", () => {
  it("linha válida sai tipada e sem problema", () => {
    expect(tiparCampos(valida)).toEqual({
      valores: {
        PROTOCOLO: "RP-2026-0481273",
        PARCEIRO: "TRANSLUZ CARGAS LTDA",
        AREA: "TRIAGEM_FINANCEIRA",
        STATUS: "ABERTO",
        VALOR: 123456,
        DATA_DEPOSITO: "2026-02-03",
        DATA_ENTRADA: "2026-02-05",
      },
      problemas: [],
    });
  });

  it.each([
    ["PROTOCOLO", "RP-26-1", "protocolo_invalido"],
    ["PARCEIRO", "  ", "parceiro_em_branco"],
    ["AREA", "", "area_em_branco"],
    ["AREA", "FINANCEIRO", "area_desconhecida"],
    ["STATUS", "", "status_em_branco"],
    ["STATUS", "aberto", "status_desconhecido"],
    ["VALOR", "#VALOR!", "valor_ilegivel"],
    ["VALOR", "0,00", "valor_nao_positivo"],
    ["VALOR", "1.000.000.000.000,00", "valor_fora_da_faixa"],
    ["DATA_DEPOSITO", "31/02/2026", "data_deposito_invalida"],
    ["DATA_ENTRADA", "", "data_entrada_invalida"],
  ] as const)("RN-08: %s = %j vira %s, e o campo fica nulo", (campo, texto, problema) => {
    const { valores, problemas } = tiparCampos({ ...valida, [campo]: texto });
    expect(problemas).toEqual([problema]);
    expect(valores[campo]).toBeNull();
    for (const outro of CAMPOS_DO_CONTRATO.filter((c) => c !== campo)) {
      expect(valores[outro], outro).not.toBeNull();
    }
  });

  it("RN-08: o maior valor que cabe em numeric(14,2) passa; um centavo a mais, não (#100)", () => {
    expect(tiparCampos({ ...valida, VALOR: "999.999.999.999,99" }).problemas).toEqual([]);
    expect(tiparCampos({ ...valida, VALOR: "999.999.999.999,99" }).valores.VALOR).toBe(
      VALOR_MAXIMO_CENTAVOS,
    );
    expect(tiparCampos({ ...valida, VALOR: "1.000.000.000.000,00" }).problemas).toEqual([
      "valor_fora_da_faixa",
    ]);
  });

  it("junta os problemas de vários campos da mesma linha", () => {
    const { problemas } = tiparCampos({ ...valida, AREA: "", VALOR: "x" });
    expect(problemas).toEqual(["area_em_branco", "valor_ilegivel"]);
  });
});
