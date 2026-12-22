import { describe, expect, it } from "vitest";
import {
  filtrosNaUrl,
  lerFiltrosDasDevolucoes,
  lerFiltrosDasQuebras,
  lerFiltrosDoArquivo,
  NOMES_DAS_SITUACOES_DA_DEVOLUCAO,
  SITUACOES_DA_DEVOLUCAO,
} from "./consultas.ts";

describe("filtros das consultas (#131)", () => {
  it("arquivo: ano de quatro dígitos, região conhecida e parte do nome", () => {
    expect(lerFiltrosDoArquivo({ ano: "2025", regiao: "R03", parceiro: " translu " })).toEqual({
      ano: 2025,
      regiao: "R03",
      parceiro: "translu",
    });
    expect(lerFiltrosDoArquivo({ ano: "25", regiao: "R99", parceiro: "x".repeat(61) })).toEqual({});
    expect(lerFiltrosDoArquivo({ ano: "2025; drop table x" })).toEqual({});
  });

  it("devoluções: só as situações da view, cada uma com nome e descrição", () => {
    for (const s of SITUACOES_DA_DEVOLUCAO) {
      expect(lerFiltrosDasDevolucoes({ situacao: s })).toEqual({ situacao: s });
      expect(NOMES_DAS_SITUACOES_DA_DEVOLUCAO[s].titulo).not.toBe("");
    }
    expect(lerFiltrosDasDevolucoes({ situacao: "todas" })).toEqual({});
  });

  it("quebras: só os campos obrigatórios da RN-08", () => {
    expect(lerFiltrosDasQuebras({ campo: "area" })).toEqual({ campo: "area" });
    expect(lerFiltrosDasQuebras({ campo: "valor" })).toEqual({});
  });

  it("os filtros voltam para a URL sem as chaves vazias", () => {
    expect(filtrosNaUrl({ ano: 2025, regiao: undefined, parceiro: "orla" })).toEqual({
      ano: "2025",
      parceiro: "orla",
    });
  });
});
