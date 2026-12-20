import { describe, expect, it } from "vitest";
import { faixaDaPagina, hrefCom, lerPaginacao, totalDePaginas } from "./paginacao.ts";

describe("paginação pela URL", () => {
  it("sem parâmetros, página 1 com o tamanho padrão", () => {
    expect(lerPaginacao({})).toEqual({ pagina: 1, tamanho: 50, deslocamento: 0 });
  });

  it("lê página e tamanho e calcula o deslocamento", () => {
    expect(lerPaginacao({ pagina: "3", tamanho: "25" })).toEqual({
      pagina: 3,
      tamanho: 25,
      deslocamento: 50,
    });
  });

  it("valor de visitante fora do esperado volta ao padrão", () => {
    for (const pagina of ["0", "-2", "abc", "1.5", "1e3", "99999999999", ""]) {
      expect(lerPaginacao({ pagina }).pagina).toBe(1);
    }
    // Ninguém pede 40 mil linhas de uma vez: só os tamanhos da lista.
    expect(lerPaginacao({ tamanho: "40000" }).tamanho).toBe(50);
    expect(lerPaginacao({ tamanho: "7" }).tamanho).toBe(50);
  });

  it("chave repetida na URL usa o primeiro valor", () => {
    expect(lerPaginacao({ pagina: ["2", "9"] }).pagina).toBe(2);
  });

  it("total de páginas nunca é zero", () => {
    expect(totalDePaginas(0, 50)).toBe(1);
    expect(totalDePaginas(50, 50)).toBe(1);
    expect(totalDePaginas(51, 50)).toBe(2);
  });

  it("faixa da página, inclusive a última, incompleta", () => {
    expect(faixaDaPagina(lerPaginacao({ pagina: "2" }), 120)).toEqual({ de: 51, ate: 100 });
    expect(faixaDaPagina(lerPaginacao({ pagina: "3" }), 120)).toEqual({ de: 101, ate: 120 });
    expect(faixaDaPagina(lerPaginacao({}), 0)).toEqual({ de: 0, ate: 0 });
  });

  it("trocar de página preserva os filtros", () => {
    expect(hrefCom("/acompanhamento", { regiao: "R03", fase: "ABERTO" }, { pagina: 2 })).toBe(
      "/acompanhamento?regiao=R03&fase=ABERTO&pagina=2",
    );
  });

  it("trocar filtro ou tamanho volta à página 1", () => {
    const atuais = { regiao: "R03", pagina: "7" };
    expect(hrefCom("/acompanhamento", atuais, { regiao: "R05" })).toBe(
      "/acompanhamento?regiao=R05",
    );
    expect(hrefCom("/acompanhamento", atuais, { tamanho: 100 })).toBe(
      "/acompanhamento?regiao=R03&tamanho=100",
    );
  });

  it("página 1 e filtro removido saem da URL", () => {
    expect(hrefCom("/arquivo", { ano: "2025", pagina: "4" }, { pagina: 1 })).toBe(
      "/arquivo?ano=2025",
    );
    expect(hrefCom("/arquivo", { ano: "2025" }, { ano: undefined })).toBe("/arquivo");
  });

  it("codifica o valor do filtro", () => {
    expect(hrefCom("/cadastro", {}, { busca: "a&b=c" })).toBe("/cadastro?busca=a%26b%3Dc");
  });
});
