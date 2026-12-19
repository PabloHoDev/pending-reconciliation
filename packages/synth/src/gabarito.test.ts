import { describe, expect, it } from "vitest";
import { COLUNAS_EXR, type LinhaComVerdade, type LinhaExr } from "./extrato.ts";
import {
  anoDaData,
  avaliarExtrato,
  classificar,
  type ContextoDoGabarito,
  valorLegivel,
} from "./gabarito.ts";

const contexto: ContextoDoGabarito = {
  carteira: new Set(["P-CART"]),
  parecidosSemAviso: new Set(["P-PARECIDO"]),
  conhecidos: new Set(["RP-2026-0000009"]),
};

function linha(campos: Partial<LinhaExr> = {}, parceiro = "P-CART"): LinhaComVerdade {
  return {
    parceiro,
    linha: {
      ...(Object.fromEntries(COLUNAS_EXR.map((c) => [c, ""])) as LinhaExr),
      PROTOCOLO: "RP-2026-0000001",
      PARCEIRO: "TRANSLUZ CARGAS LTDA",
      AREA: "TRIAGEM_FINANCEIRA",
      STATUS: "ABERTO",
      VALOR: "812,40",
      DATA_DEPOSITO: "03/02/2026",
      ...campos,
    },
  };
}

describe("leitura de campos", () => {
  it.each([
    ["03/02/2026", 2026],
    ["29/02/2028", 2028],
    ["31/02/2026", null],
    ["2026-02-03", null],
    ["3/2/26", null],
    ["", null],
  ])("anoDaData(%j) = %s", (texto, ano) => {
    expect(anoDaData(texto)).toBe(ano);
  });

  it.each([
    ["812,40", true],
    ["1.234,56", true],
    ["1234,56", true],
    ["1.234,5,6", false],
    ["#VALOR!", false],
    ["R$ 1.234,56", false],
    ["12.34.56", false],
    ["", false],
    ["999.999.999.999,99", true],
    ["1.000.000.000.000,00", false],
  ])("valorLegivel(%j) = %s", (texto, legivel) => {
    expect(valorLegivel(texto)).toBe(legivel);
  });
});

describe("RN-01: funil de protocolo novo", () => {
  const nada = new Set<string>();

  it("RN-01: linha da carteira, no funil, de 2026 e desconhecida entra como novo", () => {
    expect(classificar(linha(), contexto, nada)).toBe("novo");
  });

  it.each([
    ["parceiro fora da carteira", linha({}, "P-FORA"), "parceiro_fora_da_carteira"],
    ["área fora do funil", linha({ AREA: "AUDITORIA" }), "area_fora_do_funil"],
    ["área em branco (RN-08)", linha({ AREA: "" }), "area_fora_do_funil"],
    ["status fora do funil", linha({ STATUS: "ENCERRADO" }), "status_fora_do_funil"],
    ["data de depósito ilegível", linha({ DATA_DEPOSITO: "31/02/2026" }), "data_deposito_invalida"],
    ["depósito de ano anterior (RN-02)", linha({ DATA_DEPOSITO: "30/12/2025" }), "backlog"],
    ["depósito de ano sem base", linha({ DATA_DEPOSITO: "03/02/2027" }), "ano_sem_base"],
    ["já está num destino", linha({ PROTOCOLO: "RP-2026-0000009" }), "ja_acompanhado"],
    ["valor ilegível", linha({ VALOR: "#VALOR!" }), "valor_ilegivel"],
  ] as const)("RN-01: %s", (_caso, l, esperado) => {
    expect(classificar(l, contexto, nada)).toBe(esperado);
  });

  it("RN-01: o primeiro filtro que barra é o motivo, na ordem da regra", () => {
    const tudoErrado = linha(
      { AREA: "AUDITORIA", STATUS: "ENCERRADO", DATA_DEPOSITO: "x" },
      "P-FORA",
    );
    expect(classificar(tudoErrado, contexto, nada)).toBe("parceiro_fora_da_carteira");
    expect(classificar(linha({ STATUS: "ENCERRADO", DATA_DEPOSITO: "x" }), contexto, nada)).toBe(
      "status_fora_do_funil",
    );
  });

  it("RN-01: repetido no extrato entra uma vez só", () => {
    const g = avaliarExtrato("2026-02-03", "EXR_20260203.csv", [linha(), linha()], [], contexto);
    expect(g.novos).toEqual(["RP-2026-0000001"]);
    expect(g.funil.novo).toBe(1);
    expect(g.funil.repetido).toBe(1);
  });
});

describe("gabarito do extrato", () => {
  const linhas = [
    linha(),
    linha({ PROTOCOLO: "RP-2026-0000002", PARCEIRO: "TRANSLUS CARGAS LTDA" }, "P-PARECIDO"),
    linha({ PROTOCOLO: "RP-2026-0000003", DATA_DEPOSITO: "03/02/2027" }),
    linha({ PROTOCOLO: "RP-2026-0000004", AREA: "" }),
    linha({ PROTOCOLO: "RP-2026-0000004", AREA: "" }),
  ];
  const g = avaliarExtrato(
    "2026-02-03",
    "EXR_20260203.csv",
    linhas,
    [
      { protocolo: "RP-2026-0000003", defeito: "ano_futuro" },
      { protocolo: "RP-2026-0000004", defeito: "repetido" },
    ],
    contexto,
  );

  it("conta cada linha uma vez no funil", () => {
    expect(Object.values(g.funil).reduce((s, n) => s + n, 0)).toBe(linhas.length);
    expect(g.linhas).toBe(5);
    expect(g.trava).toBeNull();
  });

  it("aponta a linha de cada defeito: a cópia, no caso do repetido", () => {
    expect(g.defeitos).toEqual([
      { linha: 3, protocolo: "RP-2026-0000003", defeito: "ano_futuro" },
      { linha: 5, protocolo: "RP-2026-0000004", defeito: "repetido" },
    ]);
  });

  it("RN-11: avisa o parceiro parecido que a CRP não conhece, com o nome como veio", () => {
    expect(g.avisos.parceiroParecido).toEqual([
      { protocolo: "RP-2026-0000002", parceiro: "TRANSLUS CARGAS LTDA" },
    ]);
  });

  it("RN-01: avisa o depósito num ano sem base", () => {
    expect(g.avisos.anoSemBase).toEqual(["RP-2026-0000003"]);
  });
});
