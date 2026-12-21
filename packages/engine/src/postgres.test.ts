import type { BancoDaCrp } from "@orvalia/db";
import { abrirBanco, migrarBanco, type ConexaoDoBanco } from "@orvalia/db/client";
import { criarBancoDeTeste, criarPostgresDeTeste, type PostgresDeTeste } from "@orvalia/db/testing";
import {
  criarSimulacao,
  editarCrp,
  gerarMundo,
  implantarCrp,
  type GabaritoDasEquipes,
} from "@orvalia/synth";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gravar, type ResultadoDaExecucao } from "./execucao.ts";
import { hashPorTabela } from "./hash-do-banco.ts";

/**
 * O motor e o gerador pelo driver `pg` (ADR-0002), o caminho do ar: implantar, gravar dois dias com as equipes
 * editando entre eles, e comparar com o mesmo roteiro no PGlite direto. O banco tem que ficar igual, byte a byte
 * no hash. Roda num PGlite servido pelo protocolo do Postgres, ou no Postgres de verdade do CI
 * (`ORV_TESTE_POSTGRES_URL`).
 */

const TIMEOUT_MS = 600_000;
const DIAS = 2;

interface Roteiro {
  execucoes: ResultadoDaExecucao[];
  equipes: GabaritoDasEquipes[];
  hashes: Record<string, string>;
}

async function rodarRoteiro(db: BancoDaCrp): Promise<Roteiro> {
  const mundo = gerarMundo(42);
  const sim = criarSimulacao(mundo, "2026-01-05");
  const legado = sim.cargaInicial.map((p) => {
    const repasse = sim.erp.repasses.get(p);
    if (repasse === undefined) throw new Error(`repasse ${p} fora do ERP`);
    return repasse;
  });
  await implantarCrp(db, { mundo, dia: "2026-01-02", carga: legado });
  const execucoes: ResultadoDaExecucao[] = [];
  const equipes: GabaritoDasEquipes[] = [];
  for (let i = 0; i < DIAS; i++) {
    const dia = sim.avancar();
    execucoes.push(await gravar(db, { dia: dia.dia, arquivo: dia.arquivo, texto: dia.csv }));
    if (i < DIAS - 1) equipes.push(await editarCrp(db, dia.dia, 42));
  }
  return { execucoes, equipes, hashes: await hashPorTabela(db) };
}

let postgres: PostgresDeTeste;
let conexao: ConexaoDoBanco;
let pelopg: Roteiro;
let pelopglite: Roteiro;

beforeAll(async () => {
  postgres = await criarPostgresDeTeste();
  await migrarBanco(postgres.env);
  conexao = await abrirBanco(postgres.env);
  pelopg = await rodarRoteiro(conexao.db);
  const direto = await criarBancoDeTeste();
  try {
    pelopglite = await rodarRoteiro(direto.db);
  } finally {
    await direto.fechar();
  }
}, TIMEOUT_MS);

afterAll(async () => {
  await conexao?.fechar();
  await postgres?.parar();
}, TIMEOUT_MS);

describe("motor e gerador pelo driver pg (ADR-0002)", () => {
  it("grava os dias, com o painel atualizado em cada um", () => {
    expect(pelopg.execucoes.map((e) => [e.situacao, e.mensagem ?? null])).toEqual(
      Array.from({ length: DIAS }, () => ["gravada", null]),
    );
  });

  it("RN-07: as edições das equipes, como orv_web pelo pg, mandam para devoluções o que o gabarito diz", () => {
    const [gabarito] = pelopg.equipes;
    expect(gabarito?.paraDevolucao.length).toBeGreaterThan(0);
    expect(pelopg.execucoes[1]?.estados?.contagem.paraDevolucao).toBe(
      gabarito?.paraDevolucao.length,
    );
  });

  it("o banco gravado pelo pg é igual ao gravado no PGlite direto, tabela a tabela", () => {
    expect(Object.keys(pelopg.hashes).length).toBeGreaterThan(10);
    expect(pelopg.hashes).toEqual(pelopglite.hashes);
  });
});
