import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste, TIMEOUT_BANCO_MS } from "@orvalia/db/testing";
import { strFromU8, unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ABAS_DA_EXECUCAO } from "../lib/execucoes.ts";
import { baixarExecucao } from "./download.ts";
import type { ContextoDaRequisicao } from "./edicao.ts";

const SEGREDO = "segredo-do-limite-de-teste-com-32-caracteres+";
const AGORA = Date.UTC(2026, 0, 5, 12, 0, 0);
const contexto = (ip: string, maximo = 5): ContextoDaRequisicao => ({
  ip,
  segredo: SEGREDO,
  limite: { maximo, janelaMs: 10 * 60_000 },
  agora: AGORA,
});

let conexao: ConexaoPGlite;
let id: string;

const consultar = async <T = Record<string, unknown>>(texto: string, params: unknown[] = []) =>
  (await conexao.client.query<T>(texto, params)).rows;

const downloadsContados = async () =>
  (
    await consultar<{ n: number }>(
      "select coalesce(sum(contagem), 0)::int as n from demo.limites where acao = 'download'",
    )
  )[0]!.n;

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
  // Uma simulação com um aviso cujo protocolo começa com "=": o extrato é entrada de fora, como a obs das equipes.
  [{ id }] = (await consultar<{ id: string }>(
    `insert into audit.execucoes (dia_negocio, modo, situacao, versao_motor, versao_regras, contagens)
     values ('2026-01-05', 'simulacao', 'simulada', 'teste', 'teste', '{"novos": 0}') returning id`,
  )) as [{ id: string }];
  await consultar(
    `insert into audit.avisos (execucao_id, linha, tipo, protocolo) values ($1, 7, 'ano_sem_base', '=1+1')`,
    [id],
  );
}, TIMEOUT_BANCO_MS);

afterAll(() => conexao?.fechar());

describe("download da conferência (#128)", () => {
  it("pedido malformado é recusado antes do limite: não gasta a cota", async () => {
    const antes = await downloadsContados();
    const ctx = contexto("198.51.100.1");
    expect(
      (await baixarExecucao(conexao.db, { id: "../etc", formato: null, aba: null }, ctx)).status,
    ).toBe(404);
    expect((await baixarExecucao(conexao.db, { id, formato: "pdf", aba: null }, ctx)).status).toBe(
      400,
    );
    expect((await baixarExecucao(conexao.db, { id, formato: "csv", aba: "x" }, ctx)).status).toBe(
      400,
    );
    expect(await downloadsContados()).toBe(antes);
  });

  it("ADR-0004: respeita o limite de taxa por IP, com Retry-After", async () => {
    const ctx = contexto("198.51.100.2", 2);
    const pedido = { id, formato: "csv", aba: "resumo" };
    expect((await baixarExecucao(conexao.db, pedido, ctx)).status).toBe(200);
    expect((await baixarExecucao(conexao.db, pedido, ctx)).status).toBe(200);
    const recusado = await baixarExecucao(conexao.db, pedido, ctx);
    expect(recusado.status).toBe(429);
    expect(Number(recusado.cabecalhos["retry-after"])).toBeGreaterThan(0);
    // Outro endereço tem a própria cota.
    expect((await baixarExecucao(conexao.db, pedido, contexto("198.51.100.3", 2))).status).toBe(
      200,
    );
  });

  it("sem o segredo do limite, o download fica indisponível", async () => {
    const r = await baixarExecucao(
      conexao.db,
      { id, formato: null, aba: null },
      { ...contexto("198.51.100.4"), segredo: undefined },
    );
    expect(r.status).toBe(503);
  });

  it("execução que não existe: 404", async () => {
    const r = await baixarExecucao(
      conexao.db,
      { id: "00000000-0000-4000-8000-000000000000", formato: null, aba: null },
      contexto("198.51.100.5"),
    );
    expect(r.status).toBe(404);
  });

  it("xlsx: uma aba por aba da conferência, como anexo", async () => {
    const r = await baixarExecucao(
      conexao.db,
      { id, formato: "xlsx", aba: null },
      contexto("198.51.100.6"),
    );
    expect(r.status).toBe(200);
    expect(r.cabecalhos["content-disposition"]).toMatch(
      /^attachment; filename="conferencia-2026-01-05-simulacao-/,
    );
    const arquivos = unzipSync(r.corpo as Uint8Array);
    const folhas = Object.keys(arquivos).filter((n) => n.startsWith("xl/worksheets/"));
    expect(folhas).toHaveLength(ABAS_DA_EXECUCAO.length);
    // A aba que a simulação não preenche explica o porquê, em vez de chegar vazia.
    expect(strFromU8(arquivos["xl/worksheets/sheet1.xml"]!)).toContain(
      "linha de comando, que não guarda a lista",
    );
  });

  it("ADR-0004, item 3: o texto de fora que começa com = sai neutralizado no CSV", async () => {
    const r = await baixarExecucao(
      conexao.db,
      { id, formato: "csv", aba: "avisos" },
      contexto("198.51.100.7"),
    );
    expect(r.status).toBe(200);
    const csv = strFromU8(r.corpo as Uint8Array);
    expect(csv).toContain(";'=1+1;");
    expect(csv).not.toMatch(/;=1\+1;/);
  });
});
