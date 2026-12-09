import { describe, expect, it } from "vitest";
import { criarAleatorio } from "./aleatorio.ts";
import { escolhaPonderada, logNormal, normal, poisson } from "./distribuicoes.ts";

const N = 20_000;
const media = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const amostra = (f: () => number) => Array.from({ length: N }, f);

describe("distribuições", () => {
  it("normal padrão tem média 0 e desvio 1", () => {
    const a = criarAleatorio(1);
    const xs = amostra(() => normal(a));
    const m = media(xs);
    expect(m).toBeCloseTo(0, 1);
    expect(Math.sqrt(media(xs.map((x) => (x - m) ** 2)))).toBeCloseTo(1, 1);
  });

  it("log-normal respeita a mediana e tem cauda longa à direita", () => {
    const a = criarAleatorio(2);
    const xs = amostra(() => logNormal(a, 800, 0.9)).sort((x, y) => x - y);
    const mediana = xs[N / 2]!;
    expect(mediana).toBeGreaterThan(760);
    expect(mediana).toBeLessThan(840);
    expect(media(xs)).toBeGreaterThan(mediana);
    expect(xs.every((x) => x > 0)).toBe(true);
  });

  it.each([3, 30, 300])("poisson de média %d acerta média e variância", (lambda) => {
    const a = criarAleatorio(3);
    const xs = amostra(() => poisson(a, lambda));
    expect(media(xs) / lambda).toBeCloseTo(1, 1);
    const variancia = media(xs.map((x) => (x - lambda) ** 2));
    expect(variancia / lambda).toBeCloseTo(1, 0);
    expect(xs.every((x) => Number.isInteger(x) && x >= 0)).toBe(true);
  });

  it("escolha ponderada segue os pesos", () => {
    const a = criarAleatorio(4);
    const escolher = escolhaPonderada(["a", "b", "c"], [1, 3, 0]);
    const xs = Array.from({ length: N }, () => escolher(a));
    expect(xs.filter((x) => x === "b").length / N).toBeCloseTo(0.75, 1);
    expect(xs).not.toContain("c");
  });

  it("recusa pesos inválidos", () => {
    expect(() => escolhaPonderada([], [])).toThrow();
    expect(() => escolhaPonderada(["a"], [0])).toThrow();
    expect(() => escolhaPonderada(["a", "b"], [1])).toThrow();
  });
});
