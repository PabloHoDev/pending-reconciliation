import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste, TIMEOUT_BANCO_MS } from "@orvalia/db/testing";
import { sql } from "drizzle-orm";
import { strFromU8 } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ContextoDaRequisicao } from "./edicao.ts";
import { baixarExtrato, comoLeituraDoRaw, consultarCalendario } from "./erp.ts";

const SEGREDO = "segredo-do-limite-de-teste-com-32-caracteres+";
const AGORA = Date.UTC(2026, 0, 7, 12, 0, 0);
const contexto = (ip: string, maximo = 5): ContextoDaRequisicao => ({
  ip,
  segredo: SEGREDO,
  limite: { maximo, janelaMs: 10 * 60_000 },
  agora: AGORA,
});

let conexao: ConexaoPGlite;

const consultar = async <T = Record<string, unknown>>(texto: string, params: unknown[] = []) =>
  (await conexao.client.query<T>(texto, params)).rows;

const downloadsContados = async () =>
  (
    await consultar<{ n: number }>(
      "select coalesce(sum(contagem), 0)::int as n from demo.limites where acao = 'download'",
    )
  )[0]!.n;

async function execucao(dia: string, situacao: string, iniciadaEm: string): Promise<string> {
  const [{ id }] = (await consultar<{ id: string }>(
    `insert into audit.execucoes
       (dia_negocio, modo, situacao, versao_motor, versao_regras, contagens, iniciada_em, linhas_extrato)
     values ($1, 'gravacao', $2, 'teste', 'teste', '{}', $3, 2) returning id`,
    [dia, situacao, iniciadaEm],
  )) as [{ id: string }];
  return id;
}

async function extrato(execucaoId: string, dia: string, arquivo: string, campos: string[][]) {
  const [{ id }] = (await consultar<{ id: string }>(
    `insert into raw.extratos (execucao_id, dia_negocio, arquivo, sha256, cabecalho, linhas)
     values ($1, $2, $3, repeat('a', 64), array['PROTOCOLO', 'PARCEIRO', 'VALOR'], $4) returning id`,
    [execucaoId, dia, arquivo, campos.length],
  )) as [{ id: string }];
  for (const [i, c] of campos.entries()) {
    await consultar(
      "insert into raw.extrato_linhas (extrato_id, linha, campos) values ($1, $2, $3)",
      [id, i + 1, c],
    );
  }
}

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
  // Dia 5: gravado, já fora da janela (sem raw). Dia 6: recusado de manhã, gravado à tarde. Dia 7: gravado.
  await execucao("2026-01-05", "gravada", "2026-01-05T10:00:00Z");
  const recusada = await execucao("2026-01-06", "recusada", "2026-01-06T09:00:00Z");
  await extrato(recusada, "2026-01-06", "EXR_20260106.csv", [["RP-1", "VELHO", "1,00"]]);
  const gravada = await execucao("2026-01-06", "gravada", "2026-01-06T15:00:00Z");
  await extrato(gravada, "2026-01-06", "EXR_20260106.csv", [
    ["RP-2024-0000001", "TRANSLUZ; CARGAS", "1.234,56"],
    ["RP-2024-0000002", "=HYPERLINK(1)", "-10,00"],
  ]);
  const dia7 = await execucao("2026-01-07", "gravada", "2026-01-07T10:00:00Z");
  await extrato(dia7, "2026-01-07", "../../segredo.csv", [["RP-3", "ORLA", "2,00"]]);
}, TIMEOUT_BANCO_MS);

afterAll(() => conexao?.fechar());

describe("calendário do ERP (#134)", () => {
  it("um dia por linha, do mais recente, com a última execução e o arquivo só se ainda está no raw", async () => {
    const calendario = await consultarCalendario(conexao.db);
    expect(calendario.map((d) => [d.dia, d.situacao, d.arquivo])).toEqual([
      ["2026-01-07", "gravada", "../../segredo.csv"],
      ["2026-01-06", "gravada", "EXR_20260106.csv"],
      ["2026-01-05", "gravada", null],
    ]);
  });

  it("lê o raw numa transação só de leitura: a tela não escreve com o papel da simulação", async () => {
    await expect(
      comoLeituraDoRaw(conexao.db, (tx) => tx.execute(sql`delete from raw.extrato_linhas`)),
    ).rejects.toMatchObject({ cause: { message: expect.stringMatching(/read-only/) } });
    expect(await consultar("select 1 from raw.extrato_linhas")).not.toHaveLength(0);
  });
});

describe("download do extrato do dia (#134)", () => {
  it("dia malformado é recusado antes do limite: não gasta a cota", async () => {
    const antes = await downloadsContados();
    for (const dia of [
      null,
      "",
      "2026-1-6",
      "2026-13-40",
      "2026-02-31",
      "2025-02-29",
      "'; drop table x; --",
    ]) {
      expect((await baixarExtrato(conexao.db, { dia }, contexto("198.51.100.1"))).status).toBe(400);
    }
    expect(await downloadsContados()).toBe(antes);
  });

  it("devolve o extrato da última gravação do dia, no CSV da exportação única", async () => {
    const r = await baixarExtrato(conexao.db, { dia: "2026-01-06" }, contexto("198.51.100.2"));
    expect(r.status).toBe(200);
    expect(r.cabecalhos["content-disposition"]).toBe('attachment; filename="EXR_20260106.csv"');
    expect(r.cabecalhos["content-type"]).toBe("text/csv; charset=utf-8");
    const bytes = r.corpo as Uint8Array;
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const csv = strFromU8(bytes.slice(3));
    expect(csv).toBe(
      "PROTOCOLO;PARCEIRO;VALOR\r\n" +
        'RP-2024-0000001;"TRANSLUZ; CARGAS";1.234,56\r\n' +
        "RP-2024-0000002;'=HYPERLINK(1);'-10,00\r\n",
    );
    expect(csv).not.toContain("VELHO");
  });

  it("nome de arquivo fora do padrão da integração não vai para o cabeçalho", async () => {
    const r = await baixarExtrato(conexao.db, { dia: "2026-01-07" }, contexto("198.51.100.3"));
    expect(r.cabecalhos["content-disposition"]).toBe('attachment; filename="EXR_20260107.csv"');
  });

  it("dia fora da janela do raw: 404 com o motivo", async () => {
    const r = await baixarExtrato(conexao.db, { dia: "2026-01-05" }, contexto("198.51.100.4"));
    expect(r.status).toBe(404);
    expect(r.corpo).toMatch(/janela de 7 dias/);
  });

  it("o limite de taxa download recusa o excesso com Retry-After", async () => {
    const ctx = contexto("198.51.100.5", 2);
    expect((await baixarExtrato(conexao.db, { dia: "2026-01-06" }, ctx)).status).toBe(200);
    expect((await baixarExtrato(conexao.db, { dia: "2026-01-06" }, ctx)).status).toBe(200);
    const recusa = await baixarExtrato(conexao.db, { dia: "2026-01-06" }, ctx);
    expect(recusa.status).toBe(429);
    expect(Number(recusa.cabecalhos["retry-after"])).toBeGreaterThan(0);
  });

  it("sem o segredo do limite, 503 sem consultar", async () => {
    const r = await baixarExtrato(
      conexao.db,
      { dia: "2026-01-06" },
      { ...contexto("198.51.100.6"), segredo: undefined },
    );
    expect(r.status).toBe(503);
  });
});
