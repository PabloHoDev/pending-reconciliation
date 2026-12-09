import { describe, expect, it } from "vitest";
import { criarAleatorio } from "./aleatorio.ts";
import { chaveDeNome, nomeDeParceiro, nomeDigitado, nomeParecido } from "./nomes.ts";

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

describe("RN-11: nomeParecido", () => {
  it("troca uma letra só da primeira palavra, do mesmo tipo e fora da inicial", () => {
    const a = criarAleatorio(9);
    const original = "SOLPRILOG FRETES LTDA";
    for (let i = 0; i < 200; i++) {
      const parecido = nomeParecido(a, original);
      expect(parecido.endsWith(" FRETES LTDA")).toBe(true);
      expect(parecido[0]).toBe("S");
      const diferencas = [...parecido].flatMap((c, j) => (c === original[j] ? [] : [j]));
      expect(diferencas).toHaveLength(1);
      const j = diferencas[0]!;
      const vogal = (c: string) => "AEIOU".includes(c);
      expect(vogal(parecido[j]!)).toBe(vogal(original[j]!));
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
