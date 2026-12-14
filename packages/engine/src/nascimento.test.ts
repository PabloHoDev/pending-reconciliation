import { describe, expect, it } from "vitest";
import type { LinhaTipada } from "./extrato.ts";
import {
  CadastroInvalido,
  centavosParaNumeric,
  nascer,
  pracaDoCadastro,
  type CadastroDoParceiro,
} from "./nascimento.ts";

const CADASTRO: CadastroDoParceiro = {
  id: 7,
  regiao: "R01",
  cidadeHub: "Vila Aruã",
  cidadesDaRegiao: ["Vila Aruã", "Porto Aruã"],
  analistaHub: "Analista Hub 01",
  analistaCentral: "Analista Central 02",
  analistaCentralAtivo: true,
};

const linha = (extra: Partial<LinhaTipada> = {}): LinhaTipada => ({
  linha: 4,
  protocolo: "RP-2026-0000001",
  parceiro: "Transluz Cargas Ltda.",
  parceiroNormalizado: "TRANSLUZ CARGAS LTDA",
  area: "TRIAGEM_FINANCEIRA",
  status: "ABERTO",
  valorCentavos: 81240,
  dataDeposito: "2026-02-03",
  dataEntrada: "2026-02-05",
  problemas: [],
  ...extra,
});

describe("nascer", () => {
  it("RN-01: os campos do extrato entram como vieram; região, praça e analistas vêm do cadastro", () => {
    expect(nascer(linha(), CADASTRO, "2026-02-06")).toEqual({
      protocolo: "RP-2026-0000001",
      destino: "acompanhamento",
      base: "2026",
      regiao: "R01",
      praca: "Vila Aruã E OUTRAS",
      parceiroId: 7,
      area: "TRIAGEM_FINANCEIRA",
      status: "ABERTO",
      valor: "812.40",
      dataDeposito: "2026-02-03",
      dataEntrada: "2026-02-05",
      dataInicio: "2026-02-05",
      analistaHub: "Analista Hub 01",
      analistaCentral: "Analista Central 02",
    });
  });

  it("RN-01: região com uma filial só tem a cidade dela como praça", () => {
    expect(pracaDoCadastro({ cidadeHub: "Vila Aruã", cidadesDaRegiao: ["Serra Alta"] })).toBe(
      "Serra Alta",
    );
    expect(pracaDoCadastro({ cidadeHub: "Vila Aruã", cidadesDaRegiao: [] })).toBe(
      "Vila Aruã E OUTRAS",
    );
  });

  it("RN-01: sem data de entrada legível, o início é o dia de negócio", () => {
    expect(nascer(linha({ dataEntrada: null }), CADASTRO, "2026-02-06")).toMatchObject({
      dataEntrada: null,
      dataInicio: "2026-02-06",
    });
  });

  it("RN-01: analista da Central fora da equipe ativa faz o motor parar", () => {
    expect(() =>
      nascer(linha(), { ...CADASTRO, analistaCentralAtivo: false }, "2026-02-06"),
    ).toThrow(CadastroInvalido);
  });

  it("recusa a linha que não poderia ter passado pelo funil", () => {
    expect(() => nascer(linha({ valorCentavos: null }), CADASTRO, "2026-02-06")).toThrow(
      /não passou pelo funil/,
    );
  });

  it("converte centavos sem ponto flutuante", () => {
    expect(centavosParaNumeric(5)).toBe("0.05");
    expect(centavosParaNumeric(123456789)).toBe("1234567.89");
  });
});
