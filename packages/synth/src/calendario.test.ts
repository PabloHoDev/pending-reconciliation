import { describe, expect, it } from "vitest";
import {
  diasUteisAteFimDoMes,
  diaUtilAnterior,
  ehDiaUtil,
  proximoDiaUtil,
  somarDias,
} from "./calendario.ts";

describe("calendário", () => {
  it("dia útil é de segunda a sexta", () => {
    expect(ehDiaUtil("2026-01-05")).toBe(true); // segunda
    expect(ehDiaUtil("2026-01-09")).toBe(true); // sexta
    expect(ehDiaUtil("2026-01-10")).toBe(false); // sábado
    expect(ehDiaUtil("2026-01-11")).toBe(false); // domingo
  });

  it("pula o fim de semana nos dois sentidos", () => {
    expect(proximoDiaUtil("2026-01-09")).toBe("2026-01-12");
    expect(diaUtilAnterior("2026-01-12")).toBe("2026-01-09");
  });

  it("atravessa mês e ano", () => {
    expect(somarDias("2025-12-31", 1)).toBe("2026-01-01");
    expect(somarDias("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("RN-05: conta os dias úteis até o fim do mês (0 no último)", () => {
    expect(diasUteisAteFimDoMes("2026-01-30")).toBe(0); // sexta, último dia útil de janeiro
    expect(diasUteisAteFimDoMes("2026-01-29")).toBe(1);
    expect(diasUteisAteFimDoMes("2026-01-26")).toBe(4);
  });

  it("recusa data inválida em vez de rolar para o mês seguinte", () => {
    expect(() => somarDias("2026-02-30", 0)).toThrow(/Data inválida/);
    expect(() => somarDias("05/01/2026", 0)).toThrow(/Data inválida/);
  });
});
