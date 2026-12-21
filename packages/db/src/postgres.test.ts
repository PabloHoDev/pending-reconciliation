import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  abrirBanco,
  ARQUIVO_DO_SERVIDOR,
  conferirPastaLivre,
  FalhaDeConexao,
  migrarBanco,
  PastaEmUso,
  type ConexaoDoBanco,
} from "./client.ts";
import { semSegredo } from "./postgres.ts";
import { regioes } from "./schema/index.ts";
import { criarPostgresDeTeste, TIMEOUT_BANCO_MS, type PostgresDeTeste } from "./testing.ts";

/**
 * O caminho do driver `pg` (ADR-0002), o mesmo da aplicação e do ar: num PGlite servido pelo protocolo do Postgres,
 * ou no Postgres de verdade do CI (`ORV_TESTE_POSTGRES_URL`).
 */

let postgres: PostgresDeTeste;
let conexao: ConexaoDoBanco;

beforeAll(async () => {
  postgres = await criarPostgresDeTeste();
  await migrarBanco(postgres.env);
  conexao = await abrirBanco(postgres.env);
}, TIMEOUT_BANCO_MS);

afterAll(async () => {
  await conexao?.fechar();
  await postgres?.parar();
}, TIMEOUT_BANCO_MS);

describe("Postgres pelo driver pg", () => {
  it("migrarBanco aplica as migrations, e de novo não muda nada", async () => {
    const contar = async () =>
      (
        await conexao.db.execute<{ n: number }>(
          sql`select count(*)::int as n from drizzle.__drizzle_migrations`,
        )
      ).rows[0]?.n;
    const antes = await contar();
    expect(antes).toBeGreaterThan(0);
    await migrarBanco(postgres.env);
    expect(await contar()).toBe(antes);
  });

  it("lê e escreve pelo Drizzle, com as linhas do execute em rows", async () => {
    await conexao.db.insert(regioes).values({ codigo: "R01", nome: "Vale do Aruã" });
    const { rows } = await conexao.db.execute<{ nome: string }>(
      sql`select nome from crp.regioes where codigo = 'R01'`,
    );
    expect(rows).toEqual([{ nome: "Vale do Aruã" }]);
  });

  it("a transação desfeita não deixa nada", async () => {
    await conexao.db
      .transaction(async (tx) => {
        await tx.insert(regioes).values({ codigo: "R02", nome: "Serra do Aruã" });
        tx.rollback();
      })
      .catch(() => undefined);
    const { rows } = await conexao.db.execute<{ n: number }>(
      sql`select count(*)::int as n from crp.regioes where codigo = 'R02'`,
    );
    expect(rows[0]?.n).toBe(0);
  });

  it("RN-09: os papéis valem pelo driver também: orv_web não altera a área do protocolo", async () => {
    let erro = "";
    await conexao.db
      .transaction(async (tx) => {
        await tx.execute(sql`set local role orv_web`);
        await tx.execute(sql`update crp.protocolos set area = 'AUDITORIA'`);
      })
      .catch(
        (e: Error) => (erro = `${e.message} ${String((e.cause as Error | undefined)?.message)}`),
      );
    expect(erro).toMatch(/permission denied/);
  });
});

describe("erros de conexão sem segredo", () => {
  const SENHA = "s3nh4-que-nao-pode-vazar";

  it("banco fora do ar: a mensagem diz o ambiente e o host, e nunca a URL nem a senha", async () => {
    const url = `postgresql://orv_web:${SENHA}@127.0.0.1:1/orvalia`;
    const erro = await abrirBanco({ DATABASE_URL: url, ORV_AMBIENTE: "local" }).catch(
      (e: unknown) => e,
    );
    expect(erro).toBeInstanceOf(FalhaDeConexao);
    const mensagem = (erro as Error).message;
    expect(mensagem).toMatch(/Postgres de local \(127\.0\.0\.1\)/);
    expect(mensagem).not.toContain(SENHA);
    expect(mensagem).not.toContain(url);
  });

  it("semSegredo tira a URL e a senha, também a codificada", () => {
    const url = `postgresql://orv_web:${encodeURIComponent("a@b/c")}@db.exemplo/orvalia`;
    expect(semSegredo(`falhou em ${url} com a@b/c`, url)).toBe("falhou em [DATABASE_URL] com ***");
  });
});

describe("a pasta servida pelo npm run db:servir", () => {
  const pasta = mkdtempSync(join(tmpdir(), "orv-pasta-"));
  afterAll(() => rmSync(pasta, { recursive: true, force: true }));

  it("recusa abrir a pasta enquanto o servidor que a serve está vivo", () => {
    // O processo pai do teste está vivo: faz o papel do servidor.
    writeFileSync(join(pasta, ARQUIVO_DO_SERVIDOR), String(process.ppid));
    expect(() => conferirPastaLivre(pasta)).toThrow(PastaEmUso);
  });

  it("abre a pasta quando o servidor já parou e o arquivo ficou para trás", () => {
    writeFileSync(join(pasta, ARQUIVO_DO_SERVIDOR), "2147483646");
    expect(() => conferirPastaLivre(pasta)).not.toThrow();
  });
});
