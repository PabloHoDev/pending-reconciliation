import { describe, expect, it } from "vitest";
import { caminhoSeguro, criarBuscador, dobrar, lerTermos, pareceBinario } from "./termos.ts";

describe("lerTermos", () => {
  it("ignora linhas vazias e comentários e numera só os termos", () => {
    const termos = lerTermos("# comentário\n\nAlfa Beta\r\n  =XY  \n#outro\nGama\n");
    expect(termos).toEqual([
      { numero: 1, dobrado: "alfa beta", palavraInteira: false },
      { numero: 2, dobrado: "xy", palavraInteira: true },
      { numero: 3, dobrado: "gama", palavraInteira: false },
    ]);
  });

  it("descarta um = sozinho, que viraria termo vazio e casaria com tudo", () => {
    expect(lerTermos("=\n=   \n")).toEqual([]);
  });
});

describe("criarBuscador", () => {
  it("acha o termo ignorando acento e caixa, e diz a linha", () => {
    const buscar = criarBuscador(lerTermos("conciliação diária"));
    expect(buscar("linha 1\nA CONCILIACAO DIARIA roda\nlinha 3")).toEqual([{ termo: 1, linha: 2 }]);
  });

  it("com =, casa só a palavra inteira", () => {
    const buscar = criarBuscador(lerTermos("=xy"));
    expect(buscar("o XY aqui\nnão em xyz\nnem em axy\n(XY)")).toEqual([
      { termo: 1, linha: 1 },
      { termo: 1, linha: 4 },
    ]);
  });

  it("trata caracteres de regex no termo como texto", () => {
    const buscar = criarBuscador(lerTermos("a.b (c)"));
    expect(buscar("axb c")).toEqual([]);
    expect(buscar("veja a.b (c)")).toEqual([{ termo: 1, linha: 1 }]);
  });

  it("devolve um achado por termo em cada linha", () => {
    const buscar = criarBuscador(lerTermos("um\ndois"));
    expect(buscar("um e dois\num")).toEqual([
      { termo: 1, linha: 1 },
      { termo: 2, linha: 1 },
      { termo: 1, linha: 2 },
    ]);
  });
});

describe("dobrar e pareceBinario", () => {
  it("dobrar tira acento e caixa", () => {
    expect(dobrar("ÁÉÍÕÇ ão")).toBe("aeioc ao");
  });

  it("pareceBinario só para conteúdo com byte nulo", () => {
    expect(pareceBinario(new TextEncoder().encode("texto comum"))).toBe(false);
    expect(pareceBinario(new Uint8Array([0x50, 0x4b, 0x00, 0x01]))).toBe(true);
  });
});

describe("caminhoSeguro", () => {
  const buscar = criarBuscador(lerTermos("orvalia\n=crp"));

  it("devolve o caminho como está quando ele não tem termo", () => {
    expect(caminhoSeguro("scripts/termos.ts", buscar)).toEqual({
      onde: "scripts/termos.ts",
      termosNoCaminho: [],
    });
  });

  it("omite o caminho que tem termo e diz quais, uma vez cada", () => {
    expect(caminhoSeguro("docs/Orvalia-crp/orvalia.md", buscar)).toEqual({
      onde: "(caminho omitido)",
      termosNoCaminho: [1, 2],
    });
  });
});
