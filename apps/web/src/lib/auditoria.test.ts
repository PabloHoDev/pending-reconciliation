import { COLUNAS_DAS_EQUIPES } from "@orvalia/db";
import { describe, expect, it } from "vitest";
import {
  CAMPOS_AUDITADOS,
  enderecoDoProtocolo,
  filtrosDaAuditoriaNaUrl,
  lerDia,
  lerFiltrosDaAuditoria,
  lerProtocolo,
  NOMES_DOS_CAMPOS,
} from "./auditoria.ts";

describe("protocolo na URL (#130)", () => {
  it("aceita só o formato do contrato, sem diferença de maiúsculas e espaços em volta", () => {
    expect(lerProtocolo("RP-2026-0000123")).toBe("RP-2026-0000123");
    expect(lerProtocolo(" rp-2024-0373853 ")).toBe("RP-2024-0373853");
    for (const valor of [
      undefined,
      "",
      "RP-2026-123",
      "RP-2026-00001234",
      "x' or 1=1--",
      "RP-2026-000012a",
    ]) {
      expect(lerProtocolo(valor)).toBeUndefined();
    }
  });

  it("monta o caminho da tela do protocolo", () => {
    expect(enderecoDoProtocolo("RP-2026-0000123")).toBe("/protocolos/RP-2026-0000123");
  });
});

describe("filtros da auditoria (#130)", () => {
  it("todo campo auditado tem nome na tela, e os das equipes estão entre eles (RN-09)", () => {
    for (const campo of CAMPOS_AUDITADOS) expect(NOMES_DOS_CAMPOS[campo], campo).toBeDefined();
    expect(CAMPOS_AUDITADOS).toEqual(expect.arrayContaining([...COLUNAS_DAS_EQUIPES]));
  });

  it("lê só dias de calendário de verdade", () => {
    expect(lerDia("2026-02-28")).toBe("2026-02-28");
    for (const valor of [undefined, "2026-02-30", "2026-2-3", "28/02/2026", "2026-13-01"]) {
      expect(lerDia(valor)).toBeUndefined();
    }
  });

  it("valor fora do esperado vira sem filtro, e o período invertido é desvirado", () => {
    expect(
      lerFiltrosDaAuditoria({
        protocolo: "rp-2026-0000001",
        campo: "obs_hub",
        origem: "usuario",
        de: "2026-03-10",
        ate: "2026-03-01",
      }),
    ).toEqual({
      protocolo: "RP-2026-0000001",
      campo: "obs_hub",
      origem: "usuario",
      de: "2026-03-01",
      ate: "2026-03-10",
    });
    expect(
      lerFiltrosDaAuditoria({ protocolo: "x", campo: "versao", origem: "sistema", de: "ontem" }),
    ).toEqual({});
  });

  it("os filtros voltam para a URL sem as chaves vazias", () => {
    expect(filtrosDaAuditoriaNaUrl({ campo: "status", ate: "2026-03-01" })).toEqual({
      campo: "status",
      ate: "2026-03-01",
    });
  });
});
