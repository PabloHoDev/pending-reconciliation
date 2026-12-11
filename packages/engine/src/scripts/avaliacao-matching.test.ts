import { describe, expect, it } from "vitest";
import { LIMIAR_PARECIDO, MEDIDA_DO_MATCHING } from "../parecidos.ts";
import { avaliarMatching, LIMIARES } from "./avaliacao-matching.ts";

const TIMEOUT_MS = 120_000;

describe("RN-11: avaliação do matching contra o gerador", () => {
  it(
    "RN-11: a medida do motor, no limiar do motor, acha os parecidos sem avisar os outros",
    () => {
      const [damerau, levenshtein] = avaliarMatching(
        Array.from({ length: 10 }, (_, i) => i + 1),
        [MEDIDA_DO_MATCHING, "levenshtein"],
      );
      expect(damerau?.positivos).toBe(20);
      expect(damerau?.negativos).toBe(19_980);
      const noLimiar = damerau?.curva.find((p) => p.limiar === LIMIAR_PARECIDO);
      expect(noLimiar?.precisao).toBeGreaterThanOrEqual(0.9);
      expect(noLimiar?.revocacao).toBeGreaterThanOrEqual(0.9);
      // A inversão de letras é um dos erros do gerador: contar como uma edição só faz diferença.
      expect(damerau?.melhor.f1).toBeGreaterThan(levenshtein?.melhor.f1 ?? 1);
    },
    TIMEOUT_MS,
  );

  it("RN-11: a curva vai de 0,80 a 0,99, e o limiar do motor está nela", () => {
    expect(LIMIARES[0]).toBe(0.8);
    expect(LIMIARES.at(-1)).toBe(0.99);
    expect(LIMIARES).toContain(LIMIAR_PARECIDO);
  });
});
