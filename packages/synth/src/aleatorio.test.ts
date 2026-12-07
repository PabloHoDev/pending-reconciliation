import { describe, expect, it } from "vitest";
import { criarAleatorio } from "./aleatorio.ts";

const amostra = (semente: number, rotulo?: string, n = 5) => {
  const a = criarAleatorio(semente, rotulo);
  return Array.from({ length: n }, () => a.proximo());
};

describe("criarAleatorio", () => {
  it("a mesma semente e o mesmo rótulo geram a mesma sequência", () => {
    expect(amostra(42)).toEqual(amostra(42));
  });

  it("sementes ou rótulos diferentes geram sequências diferentes", () => {
    expect(amostra(42)).not.toEqual(amostra(43));
    expect(amostra(42, "a")).not.toEqual(amostra(42, "b"));
  });

  it("derivar não depende de quanto a sequência mãe já sorteou", () => {
    const mae = criarAleatorio(42);
    const antes = mae.derivar("filha").proximo();
    mae.proximo();
    mae.proximo();
    expect(mae.derivar("filha").proximo()).toBe(antes);
  });

  it("fica em [0, 1) e inteiro respeita os dois extremos", () => {
    const a = criarAleatorio(7);
    const vistos = new Set<number>();
    for (let i = 0; i < 10_000; i++) {
      const x = a.proximo();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      vistos.add(a.inteiro(1, 6));
    }
    expect([...vistos].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("é aproximadamente uniforme", () => {
    const a = criarAleatorio(1);
    const n = 60_000;
    const contagem = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < n; i++) contagem[a.inteiro(0, 5)]!++;
    for (const c of contagem) expect(Math.abs(c / n - 1 / 6)).toBeLessThan(0.01);
  });

  it("embaralhar devolve os mesmos itens sem mexer na lista original", () => {
    const original = [1, 2, 3, 4, 5, 6, 7, 8];
    const embaralhada = criarAleatorio(3).embaralhar(original);
    expect(original).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect([...embaralhada].sort()).toEqual(original);
    expect(embaralhada).not.toEqual(original);
  });

  it("recusa semente que não é inteira, intervalo invertido e lista vazia", () => {
    expect(() => criarAleatorio(1.5)).toThrow(RangeError);
    expect(() => criarAleatorio(1).inteiro(5, 1)).toThrow(RangeError);
    expect(() => criarAleatorio(1).escolher([])).toThrow(RangeError);
  });
});
