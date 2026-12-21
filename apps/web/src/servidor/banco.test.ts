import { ConexaoRecusada, schema } from "@orvalia/db";
import { migrarBanco } from "@orvalia/db/client";
import type { ConexaoPostgres } from "@orvalia/db/postgres";
import { criarPostgresDeTeste, TIMEOUT_BANCO_MS, type PostgresDeTeste } from "@orvalia/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { editarCampoDaEquipe } from "./autorizacao.ts";
import { abrirBancoDaAplicacao } from "./banco.ts";
import { consumir } from "./limite.ts";

let postgres: PostgresDeTeste;
let conexao: ConexaoPostgres;

beforeAll(async () => {
  postgres = await criarPostgresDeTeste();
  await migrarBanco(postgres.env);
  conexao = await abrirBancoDaAplicacao(postgres.env);
}, TIMEOUT_BANCO_MS);

afterAll(async () => {
  await conexao?.fechar();
  await postgres?.parar();
}, TIMEOUT_BANCO_MS);

describe("o banco da aplicação (ADR-0002)", () => {
  it("sem DATABASE_URL, recusa o PGlite e explica como servir o banco local", async () => {
    await expect(abrirBancoDaAplicacao({})).rejects.toThrow(ConexaoRecusada);
    await expect(abrirBancoDaAplicacao({})).rejects.toThrow(/npm run db:servir/);
  });

  it("conta o limite de taxa pelo driver pg, como orv_web (ADR-0004)", async () => {
    const limite = { maximo: 2, janelaMs: 60_000 };
    const chave = "a".repeat(64);
    const consumos = [];
    for (let i = 0; i < 3; i++) {
      consumos.push(await consumir(conexao.db, "edicao", chave, limite, 1_000));
    }
    expect(consumos.map((c) => c.permitido)).toEqual([true, true, false]);
  });

  it("RN-09: a edição pelo driver pg recusa o protocolo que não existe, sem tocar no banco", async () => {
    const r = await editarCampoDaEquipe(
      conexao.db,
      { persona: "central", emitidaEm: 0 },
      { protocolo: "RP-2026-0000001", campo: "obsCentral", valor: "ok", versao: 1 },
      "persona Analista da Central, IP com hash 000000000000",
    );
    expect(r).toMatchObject({ ok: false, motivo: "protocolo_nao_encontrado" });
    expect(await conexao.db.select().from(schema.protocolos)).toEqual([]);
  });
});
