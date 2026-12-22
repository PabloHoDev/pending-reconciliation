import { ConexaoRecusada, schema } from "@orvalia/db";
import { migrarBanco } from "@orvalia/db/client";
import type { ConexaoPostgres } from "@orvalia/db/postgres";
import { criarPostgresDeTeste, TIMEOUT_BANCO_MS, type PostgresDeTeste } from "@orvalia/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { editarCampoDaEquipe } from "./autorizacao.ts";
import { abrirBancoDaAplicacao } from "./banco.ts";
import { consumir } from "./limite.ts";
import { simularPelaTela, type ResultadoDaSimulacao } from "./simulacao.ts";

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

describe("Simular agora pelo driver pg (#129)", () => {
  const contexto = (ip: string) => ({
    ip,
    segredo: "segredo-do-limite-de-teste-com-32-caracteres+",
    limite: { maximo: 5, janelaMs: 10 * 60_000 },
    agora: Date.now(),
  });

  // O PGlite servido tem uma sessão só, e a trava consultiva é reentrante na mesma sessão: a disputa só existe com
  // duas conexões de verdade, no Postgres do job `postgres` do CI.
  it.skipIf(!process.env["ORV_TESTE_POSTGRES_URL"])(
    "ADR-0004, item 2: a segunda simulação simultânea recebe a recusa amigável, sem esperar",
    async () => {
      // Uma gravação com o extrato em raw, para a simulação ter de onde partir. O extrato não serve ao motor, que o
      // recusa: aqui só importa a trava.
      await conexao.db.execute(sql`
        with e as (
          insert into audit.execucoes (dia_negocio, modo, situacao, versao_motor, versao_regras)
          values ('2026-01-05', 'gravacao', 'gravada', 'teste', 'teste') returning id)
        insert into raw.extratos (execucao_id, dia_negocio, arquivo, sha256, cabecalho, linhas)
        select id, '2026-01-05', 'EXR_20260105.csv', repeat('0', 64), array['PROTOCOLO'], 0 from e`);
      // Outra instância da aplicação: o pool local tem uma conexão só, e a primeira a segura com a trava.
      const outra = await abrirBancoDaAplicacao(postgres.env);
      let segunda: ResultadoDaSimulacao | undefined;
      try {
        const primeira = await simularPelaTela(conexao.db, "nenhum", contexto("198.51.100.10"), {
          aoTravar: async () => {
            segunda = await simularPelaTela(outra.db, "nenhum", contexto("198.51.100.11"));
          },
        });
        expect(primeira).toMatchObject({ ok: true, doCache: false });
      } finally {
        await outra.fechar();
      }
      expect(segunda).toEqual({
        ok: false,
        motivo: "ocupada",
        mensagem: expect.stringMatching(/Outra simulação está rodando/),
      });
    },
    TIMEOUT_BANCO_MS,
  );
});
