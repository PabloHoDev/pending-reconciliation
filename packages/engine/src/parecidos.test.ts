import { normalizarNome } from "@orvalia/db";
import { gerarMundo } from "@orvalia/synth";
import { describe, expect, it } from "vitest";
import { criarBuscaDeParecidos, LIMIAR_PARECIDO, podeAlcancarOLimiar } from "./parecidos.ts";
import { damerau } from "./similaridade.ts";

describe("podeAlcancarOLimiar", () => {
  it("nomes do mesmo tamanho sempre podem chegar ao limiar", () => {
    expect(podeAlcancarOLimiar(10, 10)).toBe(true);
    expect(podeAlcancarOLimiar(0, 0)).toBe(true);
  });

  it("uma letra de diferença só passa quando o nome maior tem 17 letras ou mais (limiar 0,94)", () => {
    expect(LIMIAR_PARECIDO).toBe(0.94);
    expect(podeAlcancarOLimiar(15, 16)).toBe(false);
    expect(podeAlcancarOLimiar(16, 17)).toBe(true);
    expect(podeAlcancarOLimiar(17, 16)).toBe(true);
  });

  it("o teto nunca fica abaixo da similaridade de verdade", () => {
    const pares: [string, string][] = [
      ["TRANSPORTADORA BOA VIAGEM", "TRANSPORTADORA BOA VIAGEN"],
      ["TRANSPORTADORA BOA VIAGEM", "TRANSPORTADORA BOA VIAGEM X"],
      ["ALFA", "ALFAS"],
      ["", "A"],
    ];
    for (const [a, b] of pares) {
      const maior = Math.max(a.length, b.length);
      expect(damerau(a, b)).toBeLessThanOrEqual(1 - Math.abs(a.length - b.length) / maior);
    }
  });
});

describe("criarBuscaDeParecidos", () => {
  it("RN-11: o corte por tamanho dá o mesmo resultado que comparar com a carteira inteira (semente 42)", () => {
    const mundo = gerarMundo(42);
    const carteira = new Set(mundo.carteira.map((p) => normalizarNome(p.nome)));
    const buscar = criarBuscaDeParecidos(carteira, new Set());
    // Os nomes de fora e as variações de um erro de digitação dos nomes da carteira.
    const nomes = [
      ...mundo.fora.map((p) => normalizarNome(p.nome)),
      ...[...carteira]
        .filter((_, i) => i % 10 === 0)
        .flatMap((c) => [`${c}S`, c.slice(1), c.slice(0, -1) + "X"]),
    ];
    let parecidos = 0;
    for (const nome of nomes) {
      let esperado: { parecidoCom: string; similaridade: number } | null = null;
      if (!carteira.has(nome)) {
        for (const c of carteira) {
          const similaridade = damerau(nome, c);
          if (
            similaridade >= LIMIAR_PARECIDO &&
            (esperado === null || similaridade > esperado.similaridade)
          ) {
            esperado = { parecidoCom: c, similaridade };
          }
        }
      }
      expect(buscar(nome), nome).toEqual(esperado);
      if (esperado !== null) parecidos++;
    }
    expect(parecidos).toBeGreaterThan(0);
  }, 120_000);
});
