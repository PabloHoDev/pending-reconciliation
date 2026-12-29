import { describe, expect, it } from "vitest";
import { PARAMETROS_ANOMALIA } from "../anomalias.ts";
import {
  avaliarAnomalias,
  avaliarSemConfirmacao,
  LIMIARES_DE_ANOMALIA,
} from "./avaliacao-anomalias.ts";

const TIMEOUT_MS = 120_000;

describe("seção 4: avaliação das anomalias de volume contra o gerador (ADR-0007)", () => {
  it(
    "no limite do motor, acha os picos de novos injetados com poucos alarmes falsos",
    () => {
      const r = avaliarAnomalias([1, 2], 80);
      expect(r.picos).toBeGreaterThanOrEqual(4);
      const noLimite = r.curva.find((p) => p.limiar === PARAMETROS_ANOMALIA.limite)!;
      expect(noLimite.revocacao).toBeGreaterThanOrEqual(0.75);
      expect(noLimite.falsosPositivos).toBeLessThanOrEqual(r.dias * 0.05);
    },
    TIMEOUT_MS,
  );

  it("a curva tem o limite do motor, e limiar maior nunca marca mais", () => {
    expect(LIMIARES_DE_ANOMALIA).toContain(PARAMETROS_ANOMALIA.limite);
    expect([...LIMIARES_DE_ANOMALIA].sort((a, b) => a - b)).toEqual([...LIMIARES_DE_ANOMALIA]);
  });

  it(
    "seção 4 (#248): sem ninguém confirmar, a recusa fica com o dia do pico e não passa para os seguintes",
    () => {
      const r = avaliarSemConfirmacao([1, 2, 42], 80);
      expect(r.picos).toBeGreaterThanOrEqual(6);
      expect(r.picosRecusados).toBeGreaterThanOrEqual(r.picos * 0.75);
      expect(r.recusasEmCascata).toBe(0);
    },
    TIMEOUT_MS,
  );
});
