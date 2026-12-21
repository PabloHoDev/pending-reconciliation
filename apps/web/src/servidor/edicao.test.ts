import { schema } from "@orvalia/db";
import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste, TIMEOUT_BANCO_MS } from "@orvalia/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Sessao } from "../lib/personas.ts";
import { montarCenario } from "./cenario-de-teste.ts";
import { editarPelaTela, type ContextoDaRequisicao } from "./edicao.ts";
import { chaveDoIp } from "./limite.ts";

const HUB_R03: Sessao = { persona: "hub", regiao: "R03", emitidaEm: 0 };
const SEGREDO = "segredo-do-limite-de-teste-com-32-caracteres+";
const IP = "203.0.113.7";
const AGORA = Date.UTC(2026, 0, 5, 12, 0, 0);
const contexto: ContextoDaRequisicao = {
  ip: IP,
  segredo: SEGREDO,
  limite: { maximo: 2, janelaMs: 10 * 60_000 },
  agora: AGORA,
};

let conexao: ConexaoPGlite;

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
  const parceiroDe = await montarCenario(conexao);
  await conexao.db.insert(schema.protocolos).values({
    protocolo: "RP-R03",
    base: "2026",
    regiao: "R03",
    praca: "Cidade Três",
    parceiroId: parceiroDe.R03!,
    area: "RELACIONAMENTO_PARCEIRO",
    status: "ABERTO",
    valor: "812.40",
    dataDeposito: "2026-02-03",
    dataInicio: "2026-02-05",
  });
}, TIMEOUT_BANCO_MS);

afterAll(() => conexao?.fechar());

beforeEach(async () => {
  await conexao.db.delete(schema.limites);
});

async function versao() {
  const [p] = await conexao.db
    .select({ versao: schema.protocolos.versao })
    .from(schema.protocolos)
    .where(eq(schema.protocolos.protocolo, "RP-R03"));
  return p!.versao;
}

const consultar = async (texto: string) => (await conexao.client.query(texto)).rows;

const obs = async (valor: string, sessao: Sessao = HUB_R03, ctx = contexto) =>
  editarPelaTela(
    conexao.db,
    sessao,
    { protocolo: "RP-R03", campo: "obsHub", valor, versao: await versao() },
    ctx,
  );

describe("a edição pela tela (#126)", () => {
  it("ADR-0004: passa do limite de edições por IP, é recusada e não toca o protocolo", async () => {
    expect(await obs("um")).toMatchObject({ ok: true });
    expect(await obs("dois")).toMatchObject({ ok: true });
    const antes = await versao();
    expect(await obs("três")).toEqual({
      ok: false,
      motivo: "limite_de_taxa",
      mensagem: expect.stringMatching(/Tente de novo em \d+ s/),
    });
    expect(await versao()).toBe(antes);
    // Na janela seguinte, volta a editar.
    expect(await obs("quatro", HUB_R03, { ...contexto, agora: AGORA + 10 * 60_000 })).toMatchObject(
      { ok: true },
    );
  });

  it("quem não pode editar é recusado antes do limite, sem gastar a cota", async () => {
    const pedido = { protocolo: "RP-R03", campo: "obsHub", valor: "x", versao: await versao() };
    expect(await editarPelaTela(conexao.db, undefined, pedido, contexto)).toMatchObject({
      motivo: "sem_sessao",
    });
    expect(await obs("x", { persona: "gestao", emitidaEm: 0 })).toMatchObject({
      motivo: "persona_sem_edicao",
    });
    expect(
      await editarPelaTela(
        conexao.db,
        HUB_R03,
        { protocolo: "RP-R03", campo: "obsCentral", valor: "x", versao: 1 },
        contexto,
      ),
    ).toMatchObject({ motivo: "campo_de_outra_equipe" });
    expect(await consultar("select * from demo.limites")).toEqual([]);
  });

  it("a trilha leva a persona e o começo do HMAC do IP, nunca o IP", async () => {
    await obs("com autor");
    const [linha] = await consultar(
      "select usuario from audit.alteracoes where depois = 'com autor'",
    );
    const hash = chaveDoIp(IP, SEGREDO).slice(0, 12);
    expect(linha).toEqual({ usuario: `persona Analista do hub R03, IP com hash ${hash}` });
    expect(JSON.stringify(await consultar("select * from audit.alteracoes"))).not.toContain(IP);
  });

  it("sem RATE_LIMIT_SECRET, a edição é recusada e nada muda", async () => {
    const antes = await versao();
    expect(await obs("sem segredo", HUB_R03, { ...contexto, segredo: undefined })).toMatchObject({
      ok: false,
      motivo: "indisponivel",
    });
    expect(await versao()).toBe(antes);
  });
});
