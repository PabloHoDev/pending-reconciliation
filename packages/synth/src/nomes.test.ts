import { describe, expect, it } from "vitest";
import { criarAleatorio } from "./aleatorio.ts";
import {
  chaveDeNome,
  distanciaDeEdicao,
  nomeDeParceiro,
  nomeDigitado,
  nomeParecido,
} from "./nomes.ts";

describe("chaveDeNome", () => {
  it("ignora acento, caixa, pontuação e espaços repetidos", () => {
    expect(chaveDeNome("  Solprilog  Logística ltda. ")).toBe("SOLPRILOG LOGISTICA LTDA");
    expect(chaveDeNome("SOLPRILOG LOGISTICA LTDA")).toBe(chaveDeNome("solprilog logística LTDA."));
  });
});

describe("nomeDeParceiro", () => {
  it("gera nomes em caixa alta, terminando no tipo de empresa", () => {
    const a = criarAleatorio(5);
    for (let i = 0; i < 200; i++) {
      const nome = nomeDeParceiro(a);
      expect(nome).toBe(nome.toUpperCase());
      expect(nome).toMatch(/ (LTDA|ME|EIRELI|S\.A\.)$/);
      expect(nome).not.toMatch(/^(\p{Lu}{2,3})\1/u);
    }
  });
});

describe("RN-11: distanciaDeEdicao", () => {
  it.each([
    ["SOLPRILOG", "SOLPRILOG", 0],
    ["SOLPRILOG", "SOLPRELOG", 1],
    ["SOLPRILOG", "SOLPRIILOG", 1],
    ["SOLPRILOG", "SOLPRLOG", 1],
    ["SOLPRILOG", "SOLPIRLOG", 1],
    ["BESUL", "BELUZ", 2],
    ["", "ABC", 3],
    ["ÁGUA", "AGUA", 1],
  ])("%s → %s: %i", (x, y, esperado) => {
    expect(distanciaDeEdicao(x, y)).toBe(esperado);
    expect(distanciaDeEdicao(y, x)).toBe(esperado);
  });
});

describe("RN-11: nomeParecido", () => {
  it("um erro de digitação na primeira palavra, fora da inicial, com os quatro tipos de erro", () => {
    const a = criarAleatorio(9);
    const original = "SOLPRILOG FRETES LTDA";
    const tamanhos = new Set<number>();
    let inversoes = 0;
    for (let i = 0; i < 400; i++) {
      const parecido = nomeParecido(a, original);
      expect(parecido.endsWith(" FRETES LTDA")).toBe(true);
      expect(parecido[0]).toBe("S");
      expect(distanciaDeEdicao(chaveDeNome(parecido), chaveDeNome(original))).toBe(1);
      const primeira = parecido.split(" ")[0]!;
      tamanhos.add(primeira.length);
      const mesmasLetras = [...primeira].sort().join("") === [..."SOLPRILOG"].sort().join("");
      if (primeira !== "SOLPRILOG" && mesmasLetras) inversoes++;
    }
    // Troca e inversão mantêm o tamanho; letra a mais e a menos mudam.
    expect(tamanhos).toEqual(new Set([8, 9, 10]));
    expect(inversoes).toBeGreaterThan(0);
  });

  it("não tira letra de palavra com menos de cinco", () => {
    const a = criarAleatorio(3);
    for (let i = 0; i < 200; i++) {
      expect(nomeParecido(a, "ORVA FRETES LTDA").split(" ")[0]!.length).toBeGreaterThanOrEqual(4);
    }
  });
});

describe("nomeDigitado", () => {
  it("muda o texto, mas a chave continua a mesma: é o mesmo parceiro", () => {
    const a = criarAleatorio(11);
    const vistos = new Set<string>();
    for (const original of ["TRANSLUZ LOGÍSTICA LTDA", "GRAVIA FRETES ME"]) {
      for (let i = 0; i < 200; i++) {
        const digitado = nomeDigitado(a, original);
        expect(digitado).not.toBe(original);
        expect(chaveDeNome(digitado)).toBe(chaveDeNome(original));
        vistos.add(digitado);
      }
    }
    expect(vistos).toContain("TRANSLUZ LOGISTICA LTDA");
    expect(vistos).toContain("TRANSLUZ LOGÍSTICA LTDA.");
    expect([...vistos].some((n) => n.includes("  "))).toBe(true);
  });
});
