import { describe, expect, it } from "vitest";
import {
  filtrosNaUrl,
  lerFiltros,
  padraoDaBusca,
  regiaoDaGuia,
  SEM_ESTAGIO,
} from "./filtros-do-acompanhamento.ts";
import type { Sessao } from "./personas.ts";

const HUB_R03: Sessao = { persona: "hub", regiao: "R03", emitidaEm: 0 };
const CENTRAL: Sessao = { persona: "central", emitidaEm: 0 };

describe("filtros do acompanhamento pela URL", () => {
  it("a guia é a da URL; sem ela, a do hub da sessão; sem hub, a R01", () => {
    expect(regiaoDaGuia({ regiao: "R07" }, HUB_R03)).toBe("R07");
    expect(regiaoDaGuia({}, HUB_R03)).toBe("R03");
    expect(regiaoDaGuia({}, CENTRAL)).toBe("R01");
    expect(regiaoDaGuia({}, undefined)).toBe("R01");
  });

  it("valor fora da lista vira sem filtro, nunca erro", () => {
    expect(
      lerFiltros(
        {
          regiao: "R99",
          fase: "'; drop table crp.protocolos; --",
          idade: "toString",
          estagio: "QUALQUER",
          parceiro: "x".repeat(61),
        },
        undefined,
      ),
    ).toEqual({ regiao: "R01" });
  });

  it("lê cada filtro válido, e a busca vai aparada", () => {
    expect(
      lerFiltros(
        {
          regiao: ["R05", "R06"],
          fase: "EM_AUDITORIA",
          parceiro: "  translu  ",
          idade: "61-90",
          estagio: "DEVOLVIDO",
        },
        CENTRAL,
      ),
    ).toEqual({
      regiao: "R05",
      fase: "EM_AUDITORIA",
      parceiro: "translu",
      idade: "61-90",
      estagio: "DEVOLVIDO",
    });
    expect(lerFiltros({ estagio: SEM_ESTAGIO }, CENTRAL).estagio).toBe(SEM_ESTAGIO);
  });

  it("os filtros voltam para a URL sem as chaves vazias", () => {
    expect(filtrosNaUrl({ regiao: "R02", idade: "ate-30" })).toEqual({
      regiao: "R02",
      idade: "ate-30",
    });
  });

  it("% e _ da busca valem como letra no ILIKE", () => {
    expect(padraoDaBusca("50%_a\\b")).toBe("%50\\%\\_a\\\\b%");
  });
});
