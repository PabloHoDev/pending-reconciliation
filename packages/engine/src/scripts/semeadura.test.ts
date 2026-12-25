import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste, TIMEOUT_BANCO_MS } from "@orvalia/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { semear, SemeaduraRecusada, type ResumoDaSemeadura } from "./semeadura.ts";

const TIMEOUT_MS = 600_000;

describe("semear (seed do demo, semente 42, 21 a 23/01/2026)", () => {
  let conexao: ConexaoPGlite;
  let resumo: ResumoDaSemeadura;
  const consultar = async <T>(sql: string) => (await conexao.client.query<T>(sql)).rows;

  beforeAll(async () => {
    conexao = await criarBancoDeTeste();
    // Três dias que passam pelo extrato filtrado de 22/01: a trava recusa o dia, como no ar.
    resumo = await semear(conexao.db, { inicio: "2026-01-21", dias: 3, semente: 42 });
  }, TIMEOUT_MS);

  afterAll(() => conexao?.fechar());

  it("seção 4: grava os dias normais e deixa o filtrado recusado, sem parar", async () => {
    expect(resumo.gravados).toBe(2);
    expect(resumo.recusados.map((r) => r.dia)).toEqual(["2026-01-22"]);
    expect(resumo.recusados[0]?.mensagem).toMatch(/abaixo do mínimo/);
    // Com menos de 10 gravações de histórico, nada é anômalo: o seed não precisou confirmar nenhum dia (#109).
    expect(resumo.confirmados).toEqual([]);
    const execucoes = await consultar<{ dia: string; situacao: string }>(
      "select dia_negocio::text as dia, situacao from audit.execucoes order by dia_negocio",
    );
    expect(execucoes).toEqual([
      { dia: "2026-01-21", situacao: "gravada" },
      { dia: "2026-01-22", situacao: "recusada" },
      { dia: "2026-01-23", situacao: "gravada" },
    ]);
  });

  it("RN-09: as equipes editam como orv_web entre um dia e outro", async () => {
    const [n] = await consultar<{ n: number }>(
      "select count(*)::int as n from crp.protocolos where estagio_hub is not null or estagio_central is not null",
    );
    expect(n?.n).toBeGreaterThan(0);
  });

  it("grava o ERP no fim, no último dia simulado, para o avanço diário continuar dele (#52)", async () => {
    const [calendario] = await consultar<{ semente: number; inicio: string; atual: string }>(
      "select semente, inicio::text as inicio, dia_negocio_atual::text as atual from erp.calendario",
    );
    expect(calendario).toEqual({ semente: 42, inicio: "2026-01-21", atual: "2026-01-23" });
    expect(resumo.ultimoDia).toBe("2026-01-23");
  });

  it("mede o tamanho de cada schema e das maiores tabelas", () => {
    expect(resumo.total).toBeGreaterThan(0);
    expect(resumo.totalAntesDoVacuum).toBeGreaterThanOrEqual(resumo.total);
    expect(resumo.schemas.map((s) => s.tabela).sort()).toEqual(
      ["analytics", "audit", "crp", "erp", "raw", "staging"].sort(),
    );
    expect(resumo.schemas.reduce((s, x) => s + x.bytes, 0)).toBe(resumo.total);
    expect(resumo.tabelas).toHaveLength(10);
  });

  it(
    "recusa um banco que já tem CRP ou ERP, sem mexer nele",
    async () => {
      const [antes] = await consultar<{ n: number }>(
        "select count(*)::int as n from audit.execucoes",
      );
      await expect(
        semear(conexao.db, { inicio: "2026-01-21", dias: 1, semente: 42 }),
      ).rejects.toThrow(SemeaduraRecusada);
      const [depois] = await consultar<{ n: number }>(
        "select count(*)::int as n from audit.execucoes",
      );
      expect(depois?.n).toBe(antes?.n);
    },
    TIMEOUT_BANCO_MS,
  );
});
