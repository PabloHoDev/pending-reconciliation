import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ConexaoPGlite } from "./client.ts";
import { ESTAGIOS, ESTAGIOS_DAS_EQUIPES, ESTAGIOS_DO_MOTOR } from "./schema/dominio.ts";
import { membrosEquipe, parceirosCarteira, protocolos, regioes } from "./schema/index.ts";
import { criarBancoDeTeste, TIMEOUT_BANCO_MS } from "./testing.ts";

const PAPEIS = ["orv_synth", "orv_engine", "orv_web", "orv_readonly"] as const;

/** A janela de 7 dias de negócio: as únicas tabelas em que o motor apaga (limpeza no fim de cada execução). */
const JANELA_DE_7_DIAS = [
  "audit.funil_linhas",
  "raw.extrato_linhas",
  "raw.extratos",
  "staging.extrato",
  "staging.problemas",
];
type Papel = (typeof PAPEIS)[number];

/** As tabelas de audit que o motor altera depois de inserir: a execução é aberta e fechada. O resto só recebe insert. */
const AUDIT_COM_UPDATE = ["audit.execucoes"];

/** Os únicos campos de `crp.protocolos` que a aplicação pode alterar (RN-09). */
const CAMPOS_DAS_EQUIPES = [
  "analista_central",
  "analista_hub",
  "estagio_central",
  "estagio_hub",
  "obs_central",
  "obs_hub",
];

let conexao: ConexaoPGlite;
let parceiroId: number;

/**
 * Roda o SQL como `papel`, numa transação desfeita no fim: o `SET LOCAL ROLE` não vaza para o próximo teste e o
 * que o papel conseguiu escrever não suja o banco. Devolve as linhas ou a mensagem de erro do Postgres.
 */
async function comoPapel(
  papel: Papel,
  sql: string,
  params: unknown[] = [],
): Promise<{ linhas: Record<string, unknown>[] } | { erro: string }> {
  let resultado: { linhas: Record<string, unknown>[] } | { erro: string } = { linhas: [] };
  await conexao.client
    .transaction(async (tx) => {
      await tx.query(`set local role ${papel}`);
      try {
        const { rows } = await tx.query<Record<string, unknown>>(sql, params);
        resultado = { linhas: rows };
      } catch (e) {
        resultado = { erro: (e as Error).message };
      }
      await tx.rollback();
    })
    .catch(() => undefined);
  return resultado;
}

/** Tabelas de um conjunto de schemas, para conferir permissão em todas, inclusive as que vierem depois. */
async function tabelas(...schemas: string[]): Promise<string[]> {
  const { rows } = await conexao.client.query<{ tabela: string }>(
    `select schemaname || '.' || tablename as tabela from pg_tables
     where schemaname = any($1) order by 1`,
    [schemas],
  );
  return rows.map((r) => r.tabela);
}

async function pode(papel: Papel, tabela: string, privilegio: string): Promise<boolean> {
  const { rows } = await conexao.client.query<{ pode: boolean }>(
    "select has_table_privilege($1, $2, $3) as pode",
    [papel, tabela, privilegio],
  );
  return rows[0]!.pode;
}

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
  const { db } = conexao;
  await db.insert(regioes).values({ codigo: "R01", nome: "Vale do Aruã" });
  const [hub, central] = await db
    .insert(membrosEquipe)
    .values([
      { nome: "Analista Hub 01", equipe: "hub", regiao: "R01" },
      { nome: "Analista Central 01", equipe: "central" },
    ])
    .returning({ id: membrosEquipe.id });
  const [parceiro] = await db
    .insert(parceirosCarteira)
    .values({
      nome: "TRANSLUZ CARGAS LTDA",
      nomeNormalizado: "TRANSLUZ CARGAS LTDA",
      regiao: "R01",
      cidadeHub: "Vila Aruã",
      analistaHubId: hub!.id,
      analistaCentralId: central!.id,
    })
    .returning({ id: parceirosCarteira.id });
  parceiroId = parceiro!.id;
}, TIMEOUT_BANCO_MS);

afterAll(() => conexao?.fechar());

beforeEach(async () => {
  await conexao.db.delete(protocolos);
  await conexao.db.insert(protocolos).values({
    protocolo: "RP-2026-0000001",
    base: "2026",
    regiao: "R01",
    praca: "Vila Aruã",
    parceiroId,
    area: "RELACIONAMENTO_PARCEIRO",
    status: "ABERTO",
    valor: "812.40",
    dataDeposito: "2026-02-03",
    dataInicio: "2026-02-05",
  });
});

describe("papéis", () => {
  it("existem e nenhum deles faz login direto", async () => {
    const { rows } = await conexao.client.query<{ rolname: string; rolcanlogin: boolean }>(
      "select rolname, rolcanlogin from pg_roles where rolname like 'orv\\_%' order by 1",
    );
    expect(rows).toEqual([...PAPEIS].sort().map((rolname) => ({ rolname, rolcanlogin: false })));
  });
});

describe("orv_web", () => {
  it("RN-09: orv_web edita estagio_hub", async () => {
    const r = await comoPapel(
      "orv_web",
      `update crp.protocolos set estagio_hub = 'AGUARDANDO DOCUMENTO', obs_hub = 'Ligar segunda'
       where protocolo = 'RP-2026-0000001' returning estagio_hub, versao`,
    );
    expect(r).toEqual({ linhas: [{ estagio_hub: "AGUARDANDO DOCUMENTO", versao: 2 }] });
  });

  it("RN-09: orv_web edita todos os campos das equipes", async () => {
    // RN-12: o estágio vem do catálogo; analista e observação são texto.
    const atribuicoes = CAMPOS_DAS_EQUIPES.map(
      (c) => `${c} = '${c.startsWith("estagio_") ? "EM ANÁLISE" : "x"}'`,
    ).join(", ");
    const r = await comoPapel(
      "orv_web",
      `update crp.protocolos set ${atribuicoes} where protocolo = 'RP-2026-0000001' returning protocolo`,
    );
    expect(r).toEqual({ linhas: [{ protocolo: "RP-2026-0000001" }] });
  });

  it.each([
    ["area", "area = 'AUDITORIA'"],
    ["status", "status = 'ENCERRADO'"],
    ["destino", "destino = 'devolucao'"],
    ["data_inicio", "data_inicio = '2026-02-06'"],
    ["data_conclusao", "data_conclusao = '2026-03-01'"],
    ["valor", "valor = 1"],
    ["versao", "versao = 99"],
  ])(
    "RN-09: orv_web não altera area, status, destino nem datas (%s)",
    async (_campo, atribuicao) => {
      const r = await comoPapel(
        "orv_web",
        `update crp.protocolos set ${atribuicao} where protocolo = 'RP-2026-0000001'`,
      );
      expect(r).toEqual({ erro: expect.stringMatching(/permission denied/) });
    },
  );

  it("RN-09: orv_web não mistura campo da equipe com campo proibido", async () => {
    const r = await comoPapel(
      "orv_web",
      `update crp.protocolos set estagio_hub = 'EM ANÁLISE', status = 'ENCERRADO' where protocolo = 'RP-2026-0000001'`,
    );
    expect(r).toEqual({ erro: expect.stringMatching(/permission denied/) });
  });

  it("RN-09: orv_web não cria nem apaga protocolo", async () => {
    expect(await comoPapel("orv_web", "delete from crp.protocolos")).toEqual({
      erro: expect.stringMatching(/permission denied/),
    });
    expect(await pode("orv_web", "crp.protocolos", "INSERT")).toBe(false);
  });

  it("RN-09: o UPDATE do orv_web vale só para os campos das equipes", async () => {
    const { rows } = await conexao.client.query<{ tabela: string; coluna: string }>(
      `select table_schema || '.' || table_name as tabela, column_name as coluna
       from information_schema.column_privileges
       where grantee = 'orv_web' and privilege_type = 'UPDATE' order by 2`,
    );
    expect(rows).toEqual(
      CAMPOS_DAS_EQUIPES.map((coluna) => ({ tabela: "crp.protocolos", coluna })),
    );
  });

  it("lê crp e audit, sem escrever em audit", async () => {
    for (const tabela of await tabelas("crp", "audit")) {
      expect(await pode("orv_web", tabela, "SELECT"), tabela).toBe(true);
    }
    for (const tabela of await tabelas("audit")) {
      expect(await pode("orv_web", tabela, "INSERT"), tabela).toBe(false);
      expect(await pode("orv_web", tabela, "UPDATE"), tabela).toBe(false);
    }
  });
});

describe("RN-12: catálogo de estágios", () => {
  const PROTOCOLO = "RP-2026-0000001";
  const atualizar = (sql: string) =>
    conexao.client.query(`update crp.protocolos set ${sql} where protocolo = '${PROTOCOLO}'`);
  const erroDe = async (promessa: Promise<unknown>) =>
    promessa.then(
      () => "",
      (e: Error) => e.message,
    );

  it("RN-12: o banco aceita todo estágio do catálogo de cada equipe, e o vazio", async () => {
    for (const equipe of ["hub", "central"] as const) {
      for (const estagio of [...ESTAGIOS[equipe], null]) {
        const valor = estagio === null ? "null" : `'${estagio}'`;
        expect(
          await erroDe(atualizar(`estagio_${equipe} = ${valor}`)),
          `${equipe}: ${estagio}`,
        ).toBe("");
      }
    }
  });

  it.each([
    ["hub", "Aguardando nota"],
    ["hub", "devolvido"],
    ["hub", "COBRANÇA AO HUB"],
    ["central", "CONTATO COM PARCEIRO"],
    ["central", "DOSSIÊ ENVIADO"],
  ])(
    "RN-12: o banco recusa estágio fora do catálogo da equipe, mesmo para o dono (%s: %s)",
    async (equipe, estagio) => {
      expect(await erroDe(atualizar(`estagio_${equipe} = '${estagio}'`))).toMatch(
        new RegExp(`protocolos_estagio_${equipe}_do_catalogo`),
      );
    },
  );

  it("RN-12: o DEVOLVIDO da RN-07 está no catálogo das duas equipes", () => {
    expect(ESTAGIOS_DAS_EQUIPES.hub).toContain("DEVOLVIDO");
    expect(ESTAGIOS_DAS_EQUIPES.central).toContain("DEVOLVIDO");
  });

  it.each([
    ...ESTAGIOS_DO_MOTOR.hub.map((e) => ["hub", e] as const),
    ...ESTAGIOS_DO_MOTOR.central.map((e) => ["central", e] as const),
  ])(
    "RN-12: orv_web não grava estágio que só o motor escreve (%s: %s)",
    async (equipe, estagio) => {
      const r = await comoPapel(
        "orv_web",
        `update crp.protocolos set estagio_${equipe} = '${estagio}' where protocolo = '${PROTOCOLO}'`,
      );
      expect(r).toEqual({ erro: expect.stringMatching(/RN-12: o estágio do arquivo/) });
      // O motor grava (RN-06).
      expect(
        await comoPapel(
          "orv_engine",
          `update crp.protocolos set estagio_${equipe} = '${estagio}' where protocolo = '${PROTOCOLO}' returning protocolo`,
        ),
      ).toEqual({ linhas: [{ protocolo: PROTOCOLO }] });
    },
  );

  it("RN-12: vale também para o login da aplicação, que é membro do orv_web (Etapa 7)", async () => {
    await conexao.client.exec(`
      do $$ begin
        if not exists (select 1 from pg_roles where rolname = 'login_da_aplicacao') then
          create role login_da_aplicacao;
        end if;
      end $$;
      grant orv_web to login_da_aplicacao;`);
    let erro = "";
    await conexao.client
      .transaction(async (tx) => {
        await tx.query("set local role login_da_aplicacao");
        await tx
          .query(
            `update crp.protocolos set estagio_central = 'FINALIZADO' where protocolo = '${PROTOCOLO}'`,
          )
          .catch((e: Error) => (erro = e.message));
        await tx.rollback();
      })
      .catch(() => undefined);
    expect(erro).toMatch(/RN-12: o estágio do arquivo/);
  });

  it("RN-12: fora do acompanhamento, orv_web não muda o estágio, mas anota a observação", async () => {
    await atualizar(
      "destino = 'arquivo', data_conclusao = '2026-02-10', estagio_hub = 'DOSSIÊ ENVIADO', estagio_central = 'FINALIZADO'",
    );
    expect(
      await comoPapel(
        "orv_web",
        `update crp.protocolos set estagio_hub = 'DEVOLVIDO' where protocolo = '${PROTOCOLO}'`,
      ),
    ).toEqual({
      erro: expect.stringMatching(/RN-12: o estágio do protocolo .* só muda no acompanhamento/),
    });
    expect(
      await comoPapel(
        "orv_web",
        `update crp.protocolos set obs_hub = 'Comprovante enviado' where protocolo = '${PROTOCOLO}' returning obs_hub`,
      ),
    ).toEqual({ linhas: [{ obs_hub: "Comprovante enviado" }] });
  });
});

describe("controle otimista", () => {
  it("toda alteração sobe a versão e carimba atualizado_em", async () => {
    const { rows } = await conexao.client.query<{ versao: string; mudou: boolean }>(
      `update crp.protocolos set status = 'ENCERRADO' where protocolo = 'RP-2026-0000001'
       returning versao, atualizado_em = now() as mudou`,
    );
    expect(rows).toEqual([{ versao: 2, mudou: true }]);
  });

  it("quem edita com a versão velha não sobrescreve a alteração de outro", async () => {
    await conexao.client.query(
      "update crp.protocolos set status = 'ENCERRADO' where protocolo = 'RP-2026-0000001'",
    );
    const r = await comoPapel(
      "orv_web",
      `update crp.protocolos set estagio_hub = 'AGUARDANDO RETORNO'
       where protocolo = 'RP-2026-0000001' and versao = 1 returning protocolo`,
    );
    expect(r).toEqual({ linhas: [] });
  });
});

describe("orv_engine", () => {
  it("lê e escreve em todas as tabelas de crp, audit, raw e staging", async () => {
    for (const tabela of await tabelas("crp", "audit", "raw", "staging")) {
      for (const privilegio of ["SELECT", "INSERT"]) {
        expect(await pode("orv_engine", tabela, privilegio), `${privilegio} ${tabela}`).toBe(true);
      }
    }
    for (const tabela of await tabelas("crp", "raw", "staging")) {
      expect(await pode("orv_engine", tabela, "UPDATE"), `UPDATE ${tabela}`).toBe(true);
    }
  });

  it("em audit, só altera a execução: o resto da trilha só recebe insert", async () => {
    for (const tabela of await tabelas("audit")) {
      const altera = AUDIT_COM_UPDATE.includes(tabela);
      expect(await pode("orv_engine", tabela, "UPDATE"), `UPDATE ${tabela}`).toBe(altera);
    }
    expect(await comoPapel("orv_engine", "update audit.funil set linhas = 0 returning 1")).toEqual({
      erro: expect.stringMatching(/permission denied/),
    });
  });

  it("não apaga nem trunca: protocolo não some, muda de destino", async () => {
    for (const tabela of await tabelas("crp", "audit", "raw", "staging")) {
      const apaga = JANELA_DE_7_DIAS.includes(tabela);
      expect(await pode("orv_engine", tabela, "DELETE"), tabela).toBe(apaga);
      expect(await pode("orv_engine", tabela, "TRUNCATE"), tabela).toBe(false);
    }
  });

  it("só apaga a janela de 7 dias de raw, staging e audit.funil_linhas", async () => {
    expect(await tabelas("raw", "staging")).toEqual(
      JANELA_DE_7_DIAS.filter((t) => !t.startsWith("audit.")),
    );
    expect(await tabelas("audit")).toEqual(
      expect.arrayContaining(["audit.funil", "audit.funil_linhas"]),
    );
  });

  it("insere em tabela com identidade gerada", async () => {
    const r = await comoPapel(
      "orv_engine",
      "insert into crp.equipe (nome, equipe) values ('Analista Central 02', 'central') returning nome",
    );
    expect(r).toEqual({ linhas: [{ nome: "Analista Central 02" }] });
  });

  it("não escreve a fase, que é derivada (RN-04)", async () => {
    const r = await comoPapel(
      "orv_engine",
      "update crp.protocolos set fase = 'CONCLUIDO' where protocolo = 'RP-2026-0000001'",
    );
    expect(r).toEqual({ erro: expect.stringMatching(/"fase" can only be updated to DEFAULT/) });
  });
});

describe("raw e staging", () => {
  it.each(["orv_web", "orv_readonly", "orv_synth"] as const)(
    "%s não alcança o extrato carregado: só o motor mexe em raw e staging",
    async (papel) => {
      for (const tabela of await tabelas("raw", "staging")) {
        for (const privilegio of ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
          expect(await pode(papel, tabela, privilegio), `${privilegio} ${tabela}`).toBe(false);
        }
      }
      expect(await comoPapel(papel, "select count(*) from raw.extratos")).toEqual({
        erro: expect.stringMatching(/permission denied/),
      });
    },
  );
});

describe("papéis sem acesso a crp e audit", () => {
  it.each(["orv_readonly", "orv_synth"] as const)(
    "%s não lê nem escreve em nada",
    async (papel) => {
      for (const tabela of await tabelas("crp", "audit")) {
        for (const privilegio of ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
          expect(await pode(papel, tabela, privilegio), `${privilegio} ${tabela}`).toBe(false);
        }
      }
      expect(await comoPapel(papel, "select count(*) from crp.protocolos")).toEqual({
        erro: expect.stringMatching(/permission denied/),
      });
    },
  );

  it("orv_readonly não escreve em nada", async () => {
    const r = await comoPapel(
      "orv_readonly",
      "update crp.protocolos set estagio_hub = 'x' where protocolo = 'RP-2026-0000001'",
    );
    expect(r).toEqual({ erro: expect.stringMatching(/permission denied/) });
  });
});

describe("erp", () => {
  it("orv_synth lê, escreve e apaga em todas as tabelas do erp, sem truncar", async () => {
    for (const tabela of await tabelas("erp")) {
      for (const privilegio of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
        expect(await pode("orv_synth", tabela, privilegio), `${privilegio} ${tabela}`).toBe(true);
      }
      expect(await pode("orv_synth", tabela, "TRUNCATE"), tabela).toBe(false);
    }
  });

  it.each(["orv_engine", "orv_web", "orv_readonly"] as const)(
    "%s não alcança o erp: o motor só conhece o extrato em CSV",
    async (papel) => {
      expect(await tabelas("erp")).not.toHaveLength(0);
      for (const tabela of await tabelas("erp")) {
        for (const privilegio of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
          expect(await pode(papel, tabela, privilegio), `${privilegio} ${tabela}`).toBe(false);
        }
      }
      expect(await comoPapel(papel, "select count(*) from erp.repasses")).toEqual({
        erro: expect.stringMatching(/permission denied/),
      });
    },
  );
});

describe("analytics", () => {
  /** Views e views materializadas do schema: o `pg_tables` só lista tabelas. */
  async function objetosDoAnalytics(): Promise<{ nome: string; tipo: string }[]> {
    const { rows } = await conexao.client.query<{ nome: string; tipo: string }>(
      `select n.nspname || '.' || c.relname as nome, c.relkind::text as tipo
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'analytics' and c.relkind in ('r', 'v', 'm') order by 1`,
    );
    return rows;
  }

  it.each(["orv_engine", "orv_web", "orv_readonly"] as const)(
    "%s lê tudo o que está em analytics e não escreve em nada",
    async (papel) => {
      const objetos = await objetosDoAnalytics();
      expect(objetos.length).toBeGreaterThan(0);
      for (const { nome } of objetos) {
        expect(await pode(papel, nome, "SELECT"), `SELECT ${nome}`).toBe(true);
        for (const privilegio of ["INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
          expect(await pode(papel, nome, privilegio), `${privilegio} ${nome}`).toBe(false);
        }
      }
    },
  );

  it("orv_synth não alcança analytics", async () => {
    for (const { nome } of await objetosDoAnalytics()) {
      expect(await pode("orv_synth", nome, "SELECT"), nome).toBe(false);
    }
  });

  it("RN-10: orv_readonly lê a consolidada sem ler a CRP", async () => {
    const r = await comoPapel(
      "orv_readonly",
      "select protocolo, destino, fase from analytics.consolidada",
    );
    expect(r).toEqual({
      linhas: [{ protocolo: "RP-2026-0000001", destino: "acompanhamento", fase: "EM_TRATATIVA" }],
    });
  });

  it("RN-10: só o motor atualiza as views materializadas", async () => {
    const views = (await objetosDoAnalytics()).filter((o) => o.tipo === "m");
    expect(views.length).toBeGreaterThan(0);
    for (const { nome } of views) {
      expect(
        await comoPapel("orv_engine", `refresh materialized view concurrently ${nome}`),
      ).toEqual({
        linhas: [],
      });
      for (const papel of ["orv_web", "orv_readonly"] as const) {
        expect(
          await comoPapel(papel, `refresh materialized view ${nome}`),
          `${papel} ${nome}`,
        ).toEqual({ erro: expect.stringMatching(/must be owner|permission denied/) });
      }
    }
  });
});
