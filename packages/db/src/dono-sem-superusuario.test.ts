import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PASTA_MIGRATIONS } from "./client.ts";
import { TIMEOUT_BANCO_MS } from "./testing.ts";

/**
 * O banco do ar (#159): na Neon, quem migra é o dono do banco, que não é superusuário. Ele cria os papéis `orv_*` com
 * CREATEROLE, e desde o Postgres 16 isso o deixa membro de cada um só com ADMIN: sem SET e sem herdar. Aqui o PGlite
 * faz o mesmo papel. O superusuário cria o dono, passa a sessão para ele (`set session authorization`, que muda
 * também o usuário da sessão, contra quem o SET ROLE confere) e as migrations rodam como ele.
 */

const PAPEIS = [
  "orv_cadastro",
  "orv_engine",
  "orv_operador",
  "orv_readonly",
  "orv_simulacao",
  "orv_synth",
  "orv_web",
];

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
  await pg.exec(`
    insert into crp.regioes (codigo, nome) values ('R01', 'Vale do Aruã');
    insert into crp.filiais (codigo, regiao, cidade) values ('F001', 'R01', 'Vila Aruã');
    insert into crp.equipe (nome, equipe, regiao) values ('Analista Hub 01', 'hub', 'R01');
    insert into crp.equipe (nome, equipe) values ('Analista Central 01', 'central');
    insert into crp.parceiros_carteira
      (nome, nome_normalizado, regiao, cidade_hub, analista_hub_id, analista_central_id)
    select 'TRANSLUZ CARGAS LTDA', 'TRANSLUZ CARGAS LTDA', 'R01', 'Vila Aruã',
      (select id from crp.equipe where equipe = 'hub'), (select id from crp.equipe where equipe = 'central');
    insert into crp.protocolos
      (protocolo, base, regiao, praca, parceiro_id, area, status, valor, data_deposito, data_inicio)
    select 'RP-2026-0000001', '2026', 'R01', 'Vila Aruã', id, 'RELACIONAMENTO_PARCEIRO', 'ABERTO', 812.40,
      '2026-02-03', '2026-02-05'
    from crp.parceiros_carteira;
  `);
}, TIMEOUT_BANCO_MS);

afterAll(() => pg?.close());

describe("migrations pelo dono do banco sem superusuário (#159)", () => {
  it("o dono não é superusuário e criou todos os papéis", async () => {
    const { rows } = await pg.query<{ usuario: string; superusuario: boolean }>(
      "select current_user as usuario, rolsuper as superusuario from pg_roles where rolname = current_user",
    );
    expect(rows).toEqual([{ usuario: "orv_dono", superusuario: false }]);
    const papeis = await pg.query<{ rolname: string }>(
      "select rolname from pg_roles where rolname like 'orv\\_%' and rolname <> 'orv_dono' order by 1",
    );
    expect(papeis.rows.map((r) => r.rolname)).toEqual(PAPEIS);
  });

  it.each(PAPEIS)(
    "o dono entra no %s por SET ROLE, sem herdar os privilégios dele",
    async (papel) => {
      const r = await pg.transaction(async (tx) => {
        await tx.exec(`set local role ${papel}`);
        return (await tx.query<{ u: string }>("select current_user as u")).rows[0]?.u;
      });
      expect(r).toBe(papel);
      const { rows } = await pg.query<{ usa: boolean }>(
        `select pg_has_role(current_user, '${papel}', 'USAGE') as usa`,
      );
      expect(rows).toEqual([{ usa: false }]);
    },
  );

  it("RN-12 e RN-09: o dono do banco não passa pelos gatilhos da aplicação", async () => {
    // Sem a 0028, o dono era membro do orv_web sem ser superusuário, e os gatilhos o tratavam como a aplicação: a
    // edição sem `orv.usuario` era recusada e o estágio do arquivo, que é do motor, também.
    await pg.exec(
      "update crp.protocolos set estagio_hub = 'ESTORNO AO PARCEIRO' where protocolo = 'RP-2026-0000001'",
    );
    const { rows } = await pg.query<{ n: number }>(
      "select count(*)::int as n from audit.alteracoes where origem = 'usuario'",
    );
    expect(rows).toEqual([{ n: 0 }]);
  });

  it("RN-09: pelo orv_web, a edição continua com autor e com a trilha", async () => {
    await expect(
      pg.transaction(async (tx) => {
        await tx.exec("set local role orv_web");
        await tx.exec(
          "update crp.protocolos set obs_hub = 'sem autor' where protocolo = 'RP-2026-0000001'",
        );
      }),
    ).rejects.toThrow(/precisa dizer quem a fez/);
    await pg.transaction(async (tx) => {
      await tx.exec("set local role orv_web");
      await tx.query("select set_config('orv.usuario', 'persona Hub R01', true)");
      await tx.exec(
        "update crp.protocolos set obs_hub = 'Ligar segunda' where protocolo = 'RP-2026-0000001'",
      );
    });
    const { rows } = await pg.query<{ usuario: string; campo: string }>(
      "select usuario, campo from audit.alteracoes where origem = 'usuario'",
    );
    expect(rows).toEqual([{ usuario: "persona Hub R01", campo: "obs_hub" }]);
  });
});
