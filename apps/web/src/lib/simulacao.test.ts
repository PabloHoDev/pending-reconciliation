import { DEFEITOS_DA_SIMULACAO } from "@orvalia/db";
import { describe, expect, it } from "vitest";
import { DEFEITOS_NA_TELA, enderecoDoResultado, lerDefeito } from "./simulacao.ts";

const ID = "0b6f5f0e-3c1a-4d2b-9a77-1f2e3d4c5b6a";

describe("simulação na tela (#129)", () => {
  it("a tela descreve todos os defeitos do domínio, e só eles", () => {
    expect(Object.keys(DEFEITOS_NA_TELA).sort()).toEqual([...DEFEITOS_DA_SIMULACAO].sort());
  });

  it("lê só um defeito conhecido", () => {
    expect(lerDefeito("extrato_filtrado")).toBe("extrato_filtrado");
    for (const valor of [undefined, null, "", "EXTRATO_FILTRADO", "nenhum ", 1, ["nenhum"]]) {
      expect(lerDefeito(valor)).toBeUndefined();
    }
  });

  it("vai para a aba pedida, ou para a primeira quando ela não existe", () => {
    expect(enderecoDoResultado(ID, "devolucao", false)).toBe(`/execucoes/${ID}?aba=devolucao`);
    expect(enderecoDoResultado(ID, "//fora.example", false)).toBe(`/execucoes/${ID}?aba=novos`);
    expect(enderecoDoResultado(ID, null, false)).toBe(`/execucoes/${ID}?aba=novos`);
  });

  it("avisa quando o resultado veio do cache", () => {
    expect(enderecoDoResultado(ID, "resumo", true)).toBe(`/execucoes/${ID}?aba=resumo&cache=1`);
  });
});
