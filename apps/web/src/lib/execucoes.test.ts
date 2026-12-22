import { describe, expect, it } from "vitest";
import { contagemDaAba, descreverAviso, lerAba, lerIdDaExecucao } from "./execucoes.ts";

/** Um id válido, para montar os inválidos a partir dele. */
const VALIDO = "35d9ccd4-9ade-4b2b-9c72-c976713715dd";

describe("execuções na URL (#128)", () => {
  it("só aceita um uuid como id: o banco nunca recebe outra coisa", () => {
    expect(lerIdDaExecucao(VALIDO.toUpperCase())).toBe(VALIDO);
    for (const ruim of ["", "1", "../etc/passwd", `${VALIDO}'--`, `${VALIDO} or 1=1`]) {
      expect(lerIdDaExecucao(ruim)).toBeUndefined();
    }
  });

  it("aba desconhecida volta à primeira", () => {
    expect(lerAba("avisos")).toBe("avisos");
    expect(lerAba("<script>")).toBe("novos");
    expect(lerAba(undefined)).toBe("novos");
  });
});

describe("número de cada guia", () => {
  const contagens = {
    novos: 34,
    estados_atualizados: 244,
    avisos_parceiro_parecido: 2,
    avisos_repetido: 1,
  };
  const funil = [
    { resultado: "novo", linhas: 34 },
    { resultado: "repetido", linhas: 2 },
    { resultado: "backlog", linhas: 10 },
  ];

  it("vem das contagens do motor e do funil", () => {
    expect(contagemDaAba("novos", contagens, funil)).toBe(34);
    expect(contagemDaAba("atualizacoes", contagens, funil)).toBe(244);
    expect(contagemDaAba("avisos", contagens, funil)).toBe(3);
    expect(contagemDaAba("descartados", contagens, funil)).toBe(12);
  });

  it("sem contagem, a guia fica sem número, em vez de mostrar zero", () => {
    expect(contagemDaAba("conclusao", {}, [])).toBeUndefined();
    expect(contagemDaAba("avisos", {}, [])).toBeUndefined();
    expect(contagemDaAba("descartados", {}, [{ resultado: "novo", linhas: 0 }])).toBeUndefined();
    expect(contagemDaAba("quebras", contagens, funil)).toBeUndefined();
  });
});

describe("descrição dos avisos", () => {
  it("cada tipo numa frase", () => {
    expect(
      descreverAviso("parceiro_parecido", {
        parceiro: "TRANSLUS CARGAS",
        parecidoCom: "TRANSLUZ CARGAS LTDA",
        similaridade: 0.9412,
      }),
    ).toBe('"TRANSLUS CARGAS" parece "TRANSLUZ CARGAS LTDA" (similaridade 0,94)');
    expect(descreverAviso("repetido", { linhas: [3, 9] })).toBe(
      "Repetido no extrato, nas linhas 3, 9 (RN-03)",
    );
  });
});
