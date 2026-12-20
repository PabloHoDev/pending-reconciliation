import { describe, expect, it } from "vitest";
import {
  contar,
  formatarData,
  formatarDataHora,
  formatarDuracao,
  formatarMoeda,
  formatarNumero,
  formatarPercentual,
} from "./formatos.ts";

// O Intl separa o "R$" do valor com espaço não separável (U+00A0).
const nbsp = "\u00a0";

describe("formatos pt-BR", () => {
  it("números com ponto de milhar e vírgula decimal", () => {
    expect(formatarNumero(40123)).toBe("40.123");
    expect(formatarNumero(1234.5, 2)).toBe("1.234,50");
    expect(formatarNumero(0)).toBe("0");
  });

  it("percentual a partir da fração", () => {
    expect(formatarPercentual(0.873)).toBe("87,3 %");
    expect(formatarPercentual(1, 0)).toBe("100 %");
  });

  it("valores em R$", () => {
    expect(formatarMoeda(1234.5)).toBe(`R$${nbsp}1.234,50`);
    expect(formatarMoeda(-12)).toBe(`-R$${nbsp}12,00`);
  });

  it("dia de negócio sem passar por fuso: 05/01 não vira 04/01", () => {
    expect(formatarData("2026-01-05")).toBe("05/01/2026");
    expect(formatarData("2026-12-31")).toBe("31/12/2026");
    expect(() => formatarData("05/01/2026")).toThrow(/AAAA-MM-DD/);
  });

  it("instante no fuso de São Paulo", () => {
    expect(formatarDataHora("2026-01-05T21:30:00Z")).toBe("05/01/2026, 18:30");
    // Meia-noite e meia em UTC ainda é o dia anterior em São Paulo.
    expect(formatarDataHora(new Date("2026-01-06T00:30:00Z"))).toBe("05/01/2026, 21:30");
    expect(() => formatarDataHora("ontem")).toThrow(/inválido/);
  });

  it("duração de etapa em ms, s ou min", () => {
    expect(formatarDuracao(850)).toBe("850 ms");
    expect(formatarDuracao(12_400)).toBe("12,4 s");
    expect(formatarDuracao(125_000)).toBe("2 min 05 s");
  });

  it("valor ausente vira travessão, nunca NaN ou 'null'", () => {
    for (const f of [formatarNumero, formatarPercentual, formatarMoeda, formatarDuracao]) {
      expect(f(null)).toBe("—");
      expect(f(undefined)).toBe("—");
      expect(f(Number.NaN)).toBe("—");
    }
    expect(formatarData(null)).toBe("—");
    expect(formatarDataHora(undefined)).toBe("—");
  });

  it("concordância de número", () => {
    expect(contar(1, "protocolo")).toBe("1 protocolo");
    expect(contar(1200, "protocolo")).toBe("1.200 protocolos");
    expect(contar(2, "aviso de parecido", "avisos de parecido")).toBe("2 avisos de parecido");
  });
});
