import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { PASTA_MIGRATIONS } from "@orvalia/db/client";
import { TIMEOUT_BANCO_MS } from "@orvalia/db/testing";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * A conferência dos papéis do ar (#232): o CONTRIBUTING traz os comandos que criam os logins `orv_app` e
 * `orv_agendamento`, a consulta que o dono roda no SQL Editor da Neon e a tabela do resultado esperado. Aqui os três
 * saem do próprio documento e rodam no PGlite, com as migrations aplicadas por um dono sem superusuário, como na Neon
 * (#159). Se o documento mudar um sem mudar os outros, o teste falha.
 */

const CONTRIBUTING = readFileSync(new URL("../CONTRIBUTING.md", import.meta.url), "utf8");

/** Os blocos `sql` do documento, na ordem. */
const BLOCOS_SQL = [...CONTRIBUTING.matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => m[1] ?? "");

function blocoQueCria(login: string): string {
  const bloco = BLOCOS_SQL.find((b) => b.includes(`CREATE ROLE ${login} LOGIN`));
  if (bloco === undefined) throw new Error(`O CONTRIBUTING não cria o ${login}`);
  // A senha é gerada na hora por quem cria o login; aqui qualquer uma serve.
  return bloco.replaceAll("<gerada>", "senha-de-teste");
}

const CONSULTA = BLOCOS_SQL.find((b) => b.startsWith("-- conferencia-dos-papeis"));

/** As linhas da tabela logo depois da consulta, sem o cabeçalho e o separador. */
function resultadoEsperado(): string[][] {
  const depois = CONTRIBUTING.slice(CONTRIBUTING.indexOf("-- conferencia-dos-papeis"));
  const tabela = depois.slice(depois.indexOf("\n| login"));
  const linhas = [];
  for (const linha of tabela.split("\n").slice(1)) {
    if (linha.trim() === "") {
      if (linhas.length > 0) break;
      continue;
    }
    if (!linha.startsWith("|")) break;
    linhas.push(linha);
  }
  return linhas
    .slice(2) // o cabeçalho e o separador
    .map((l) =>
      l
        .split("|")
        .slice(1, -1)
        .map((c) => c.trim()),
    );
}

let pg: PGlite;

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(`
    create role orv_dono login createrole createdb bypassrls;
    alter database postgres owner to orv_dono;
    alter schema public owner to orv_dono;
    set session authorization orv_dono;
  `);
  await migrate(drizzle(pg), { migrationsFolder: PASTA_MIGRATIONS });
  await pg.exec(blocoQueCria("orv_app"));
  await pg.exec(blocoQueCria("orv_agendamento"));
}, TIMEOUT_BANCO_MS);

afterAll(() => pg?.close());

describe("conferência dos papéis do ar (#232)", () => {
  it("o CONTRIBUTING traz a consulta e o resultado esperado", () => {
    expect(CONSULTA).toBeDefined();
    expect(resultadoEsperado().length).toBeGreaterThan(0);
  });

  it(
    "a consulta, sobre os logins criados como o documento manda, dá a tabela do documento",
    async () => {
      const { rows } = await pg.query<Record<string, string>>(CONSULTA ?? "");
      const obtido = rows.map((r) => [
        r.login,
        r.papel,
        r.herda,
        r.por_set,
        r.admin,
        r.atributo_de_dono,
      ]);
      expect(obtido).toEqual(resultadoEsperado());
    },
    TIMEOUT_BANCO_MS,
  );

  it(
    "um papel a mais aparece como linha a mais, e o atributo de dono como sim",
    async () => {
      await pg.exec(`
        create role orv_intruso;
        grant orv_intruso to orv_app;
        alter role orv_agendamento createdb;
      `);
      try {
        const { rows } = await pg.query<Record<string, string>>(CONSULTA ?? "");
        expect(rows.map((r) => r.papel)).toContain("orv_intruso");
        expect(
          rows.filter((r) => r.login === "orv_agendamento").map((r) => r.atributo_de_dono),
        ).toEqual(["sim", "sim"]);
      } finally {
        await pg.exec(`
          revoke orv_intruso from orv_app;
          drop role orv_intruso;
          alter role orv_agendamento nocreatedb;
        `);
      }
    },
    TIMEOUT_BANCO_MS,
  );
});
