import { describe, expect, it } from "vitest";
import { normalizarNome } from "./normalizar.ts";

describe("RN-01: normalizarNome", () => {
  it.each([
    ["TRANSLUZ LOGÍSTICA LTDA", "TRANSLUZ LOGISTICA LTDA"],
    ["transluz logística ltda.", "TRANSLUZ LOGISTICA LTDA"],
    ["  TRANSLUZ  LOGISTICA   LTDA ", "TRANSLUZ LOGISTICA LTDA"],
    ["DISTRIBUIÇÃO ÁGIL S.A.", "DISTRIBUICAO AGIL S A"],
  ])("RN-01: %j → %j", (entrada, esperado) => {
    expect(normalizarNome(entrada)).toBe(esperado);
  });

  it("RN-01: nome parecido continua diferente (RN-11 decide)", () => {
    expect(normalizarNome("SOLPRELOG FRETES LTDA")).not.toBe(
      normalizarNome("SOLPRILOG FRETES LTDA"),
    );
  });
});
