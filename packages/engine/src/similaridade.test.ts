import { describe, expect, it } from "vitest";
import { damerau, edicoes, jaroWinkler, levenshtein, MEDIDAS, trigramas } from "./similaridade.ts";

describe("RN-11: edicoes", () => {
  it.each([
    ["SOLPRILOG", "SOLPRILOG", 0, 0],
    ["SOLPRILOG", "SOLPRELOG", 1, 1],
    ["SOLPRILOG", "SOLPRIILOG", 1, 1],
    ["SOLPRILOG", "SOLPRLOG", 1, 1],
    ["SOLPRILOG", "SOLPIRLOG", 2, 1],
    ["BESUL", "BELUZ", 2, 2],
    ["", "ABC", 3, 3],
  ])("%s → %s: %i sem inversão, %i com", (x, y, semInversao, comInversao) => {
    expect(edicoes(x, y, false)).toBe(semInversao);
    expect(edicoes(y, x, false)).toBe(semInversao);
    expect(edicoes(x, y, true)).toBe(comInversao);
    expect(edicoes(y, x, true)).toBe(comInversao);
  });
});

describe("RN-11: medidas de similaridade", () => {
  it("todas dão 1 para nomes iguais e ficam entre 0 e 1", () => {
    const pares = [
      ["TRANSLUZ CARGAS LTDA", "TRANSLUZ CARGAS LTDA"],
      ["TRANSLUZ CARGAS LTDA", "TRANSLUS CARGAS LTDA"],
      ["TRANSLUZ CARGAS LTDA", "GRAVIA FRETES ME"],
      ["A", "B"],
    ] as const;
    for (const medir of Object.values(MEDIDAS)) {
      for (const [x, y] of pares) {
        const s = medir(x, y);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(1);
        expect(medir(y, x)).toBeCloseTo(s, 10);
      }
      expect(medir("TRANSLUZ CARGAS LTDA", "TRANSLUZ CARGAS LTDA")).toBe(1);
    }
  });

  it("Levenshtein e Damerau pesam as edições pelo tamanho do nome maior", () => {
    expect(levenshtein("SOLPRILOG", "SOLPRELOG")).toBeCloseTo(1 - 1 / 9);
    expect(levenshtein("SOLPRILOG", "SOLPIRLOG")).toBeCloseTo(1 - 2 / 9);
    expect(damerau("SOLPRILOG", "SOLPIRLOG")).toBeCloseTo(1 - 1 / 9);
    expect(damerau("", "")).toBe(1);
  });

  it("Jaro-Winkler: o exemplo clássico MARTHA × MARHTA", () => {
    expect(jaroWinkler("MARTHA", "MARHTA")).toBeCloseTo(0.9611, 4);
    expect(jaroWinkler("ABC", "")).toBe(0);
  });

  it("trigramas: um nome com uma letra trocada perde só os trigramas daquela letra", () => {
    // "  AB", " AB", "ABC", "BC " → 4 trigramas em cada; trocando C por D, ficam 2 em comum de 6.
    expect(trigramas("ABC", "ABD")).toBeCloseTo(2 / 6);
  });
});
