import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ConexaoPGlite } from "./client.ts";
import { ESTAGIOS, ESTAGIOS_DAS_EQUIPES, ESTAGIOS_DO_MOTOR } from "./schema/dominio.ts";
import { filiais, membrosEquipe, parceirosCarteira, protocolos, regioes } from "./schema/index.ts";
import { criarBancoDeTeste, TIMEOUT_BANCO_MS } from "./testing.ts";

const PAPEIS = [
  "orv_synth",
  "orv_engine",
  "orv_web",
  "orv_readonly",
  "orv_cadastro",
  "orv_simulacao",
  "orv_operador",
] as const;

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

/** RN-13: as tabelas do cadastro que a gestão lê, e as colunas que ela inclui e altera em cada uma. */
const CADASTRO_DA_GESTAO = {
  "crp.regioes": { insere: [], altera: [] },
  "crp.filiais": { insere: [], altera: [] },
  "crp.equipe": { insere: ["equipe", "nome", "regiao"], altera: ["ativo"] },
  "crp.parceiros_carteira": {
    insere: [
      "analista_central_id",
      "analista_hub_id",
      "cidade_hub",
      "nome",
      "nome_normalizado",
      "regiao",
    ],
    altera: ["analista_central_id", "analista_hub_id", "ativo"],
  },
  "crp.parceiros_fora": { insere: ["nome", "nome_normalizado"], altera: [] },
  "crp.parceiro_aliases": { insere: ["nome", "nome_normalizado", "parceiro_id"], altera: [] },
} as const satisfies Record<string, { insere: string[]; altera: string[] }>;

let conexao: ConexaoPGlite;
let parceiroId: number;
let hubId: number;
let centralId: number;

/** Quem edita nos testes de papel: a edição das equipes sem `orv.usuario` é recusada (RN-09, migration `0019`). */
const USUARIO_DO_TESTE = "persona de teste, IP com hash 000000000000";

/**
 * Roda o SQL como `papel`, numa transação desfeita no fim: o `SET LOCAL ROLE` não vaza para o próximo teste e o
 * que o papel conseguiu escrever não suja o banco. Diz quem edita (`orv.usuario`), como a aplicação. Devolve as
 * linhas ou a mensagem de erro do Postgres.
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
      await tx.query("select set_config('orv.usuario', $1, true)", [USUARIO_DO_TESTE]);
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
  await db.insert(filiais).values({ codigo: "F001", regiao: "R01", cidade: "Vila Aruã" });
  const [hub, central] = await db
    .insert(membrosEquipe)
    .values([
      { nome: "Analista Hub 01", equipe: "hub", regiao: "R01" },
      { nome: "Analista Central 01", equipe: "central" },
    ])
    .returning({ id: membrosEquipe.id });
  hubId = hub!.id;
  centralId = central!.id;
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
       where grantee = 'orv_web' and privilege_type = 'UPDATE' and table_schema <> 'demo' order by 2`,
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

describe("RN-09: trilha das edições das equipes (ADR-0011)", () => {
  const PROTOCOLO = "RP-2026-0000001";

  /**
   * Edita como a aplicação: o papel, quem fez em `orv.usuario` (se houver) e a trilha de origem `usuario` lida pelo
   * dono do banco no fim. Tudo numa transação desfeita.
   */
  async function editarComo(
    comando: string,
    { papel = "orv_web", usuario = USUARIO_DO_TESTE as string | null } = {},
  ): Promise<{ erro?: string; trilha: Record<string, unknown>[] }> {
    let erro: string | undefined;
    let trilha: Record<string, unknown>[] = [];
    await conexao.client
      .transaction(async (tx) => {
        await tx.query(`set local role ${papel}`);
        if (usuario) await tx.query("select set_config('orv.usuario', $1, true)", [usuario]);
        await tx.query(comando).catch((e: Error) => (erro = e.message));
        await tx.query("reset role");
        trilha = (
          await tx.query<Record<string, unknown>>(
            `select origem::text, usuario, protocolo, campo, antes, depois, execucao_id
             from audit.alteracoes order by id`,
          )
        ).rows;
        await tx.rollback();
      })
      .catch(() => undefined);
    return erro === undefined ? { trilha } : { erro, trilha };
  }

  it("RN-09: cada campo que a aplicação altera vai para a trilha, com antes, depois e quem fez", async () => {
    await conexao.client.query(
      `update crp.protocolos set obs_hub = 'Ligar segunda' where protocolo = '${PROTOCOLO}'`,
    );
    const r = await editarComo(
      `update crp.protocolos set estagio_hub = 'EM ANÁLISE', obs_hub = null, analista_central = 'Analista Central 01'
       where protocolo = '${PROTOCOLO}'`,
    );
    const linha = {
      origem: "usuario",
      usuario: USUARIO_DO_TESTE,
      protocolo: PROTOCOLO,
      execucao_id: null,
    };
    expect(r).toEqual({
      trilha: [
        { ...linha, campo: "estagio_hub", antes: null, depois: "EM ANÁLISE" },
        { ...linha, campo: "obs_hub", antes: "Ligar segunda", depois: null },
        { ...linha, campo: "analista_central", antes: null, depois: "Analista Central 01" },
      ],
    });
  });

  it("RN-09: o campo regravado com o mesmo valor não entra na trilha", async () => {
    const r = await editarComo(
      `update crp.protocolos set obs_hub = obs_hub, estagio_hub = 'EM ANÁLISE' where protocolo = '${PROTOCOLO}'`,
    );
    expect(r.trilha.map((t) => t.campo)).toEqual(["estagio_hub"]);
  });

  it("RN-09: sem dizer quem fez, a edição é recusada e nada muda", async () => {
    const r = await editarComo(
      `update crp.protocolos set obs_hub = 'sem autor' where protocolo = '${PROTOCOLO}'`,
      { usuario: null },
    );
    expect(r).toEqual({
      erro: expect.stringMatching(/RN-09: a edição do protocolo .* precisa dizer quem a fez/),
      trilha: [],
    });
  });

  it("RN-09: vale também para o login da aplicação, que é membro do orv_web (Etapa 7)", async () => {
    await conexao.client.exec(`
      do $$ begin
        if not exists (select 1 from pg_roles where rolname = 'login_da_aplicacao') then
          create role login_da_aplicacao;
        end if;
      end $$;
      grant orv_web to login_da_aplicacao;`);
    const editar = (usuario: string | null) =>
      editarComo(`update crp.protocolos set obs_central = 'ok' where protocolo = '${PROTOCOLO}'`, {
        papel: "login_da_aplicacao",
        usuario,
      });
    expect((await editar(null)).erro).toMatch(/precisa dizer quem a fez/);
    expect((await editar(USUARIO_DO_TESTE)).trilha).toMatchObject([
      { origem: "usuario", campo: "obs_central", depois: "ok" },
    ]);
  });

  it("o motor e o dono do banco não entram na trilha das equipes: o motor grava a própria, com a execução", async () => {
    for (const papel of ["orv_engine", "postgres"]) {
      const r = await editarComo(
        `update crp.protocolos set estagio_central = 'FINALIZADO' where protocolo = '${PROTOCOLO}'`,
        { papel, usuario: null },
      );
      expect(r, papel).toEqual({ trilha: [] });
    }
  });

  it("RN-09: o orv_web não escreve na trilha como motor, nem fora dos campos das equipes", async () => {
    const inserir = (colunas: string, valores: string) =>
      comoPapel("orv_web", `insert into audit.alteracoes (${colunas}) values (${valores})`);
    expect(
      await inserir(
        "origem, protocolo, campo, antes, depois",
        `'motor', '${PROTOCOLO}', 'area', 'A', 'B'`,
      ),
    ).toEqual({ erro: expect.stringMatching(/alteracoes_quem_alterou/) });
    expect(
      await inserir(
        "origem, usuario, protocolo, campo, antes, depois",
        `'usuario', 'x', '${PROTOCOLO}', 'status', 'ABERTO', 'ENCERRADO'`,
      ),
    ).toEqual({ erro: expect.stringMatching(/alteracoes_usuario_so_nos_campos_das_equipes/) });
    expect(
      await inserir(
        "origem, execucao_id, protocolo, campo, antes, depois",
        `'motor', gen_random_uuid(), '${PROTOCOLO}', 'area', 'A', 'B'`,
      ),
    ).toEqual({ erro: expect.stringMatching(/permission denied/) });
    expect(await comoPapel("orv_web", "update audit.alteracoes set depois = 'x'")).toEqual({
      erro: expect.stringMatching(/permission denied/),
    });
  });
});

describe("crp.v_acompanhamento (#126)", () => {
  it("traz só o acompanhamento, com o parceiro e a idade até o dia de referência", async () => {
    const r = await comoPapel(
      "orv_web",
      `select v.protocolo, v.parceiro, v.idade_dias, v.versao,
              (select dia from analytics.dia_referencia) - date '2026-02-05' as esperada
       from crp.v_acompanhamento v`,
    );
    expect(r).toMatchObject({
      linhas: [{ protocolo: "RP-2026-0000001", parceiro: "TRANSLUZ CARGAS LTDA", versao: 1 }],
    });
    const [linha] = (r as { linhas: Record<string, unknown>[] }).linhas;
    expect(linha?.idade_dias).toBe(linha?.esperada);

    await conexao.client.query(
      "update crp.protocolos set destino = 'arquivo', data_conclusao = '2026-02-10' where protocolo = 'RP-2026-0000001'",
    );
    expect(await comoPapel("orv_web", "select protocolo from crp.v_acompanhamento")).toEqual({
      linhas: [],
    });
  });

  it("o motor e a aplicação leem; o orv_readonly, que não lê a CRP, também não lê a view", async () => {
    expect(await pode("orv_web", "crp.v_acompanhamento", "SELECT")).toBe(true);
    expect(await pode("orv_engine", "crp.v_acompanhamento", "SELECT")).toBe(true);
    for (const papel of ["orv_readonly", "orv_synth", "orv_cadastro"] as const) {
      expect(await pode(papel, "crp.v_acompanhamento", "SELECT"), papel).toBe(false);
    }
    for (const privilegio of ["INSERT", "UPDATE", "DELETE"]) {
      expect(await pode("orv_web", "crp.v_acompanhamento", privilegio), privilegio).toBe(false);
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

describe("RN-13: cadastro pela gestão da CRP (orv_cadastro)", () => {
  type Resultado = { linhas: Record<string, unknown>[] } | { erro: string };

  /**
   * Roda os comandos como a ação da gestão roda: `SET LOCAL ROLE`, quem fez em `orv.usuario` e, no fim, a trilha
   * lida pelo dono do banco. Tudo numa transação desfeita. Devolve o resultado do último comando (ou o primeiro erro)
   * e a trilha que ficou.
   */
  async function comoGestao(
    comandos: string[],
    { usuario = "gestao:teste", papel = "orv_cadastro" } = {},
  ): Promise<{ resultado: Resultado; trilha: Record<string, unknown>[] }> {
    let resultado: Resultado = { linhas: [] };
    let trilha: Record<string, unknown>[] = [];
    await conexao.client
      .transaction(async (tx) => {
        await tx.query(`set local role ${papel}`);
        if (usuario) await tx.query("select set_config('orv.usuario', $1, true)", [usuario]);
        try {
          for (const comando of comandos) {
            resultado = { linhas: (await tx.query<Record<string, unknown>>(comando)).rows };
          }
        } catch (e) {
          resultado = { erro: (e as Error).message };
        }
        await tx.query("reset role");
        trilha = (
          await tx.query<Record<string, unknown>>(
            `select usuario, tabela::text, operacao::text, antes, depois
             from audit.alteracoes_cadastro order by id`,
          )
        ).rows;
        await tx.rollback();
      })
      .catch(() => undefined);
    return { resultado, trilha };
  }

  async function colunas(tabela: string): Promise<string[]> {
    const [schema, nome] = tabela.split(".");
    const { rows } = await conexao.client.query<{ coluna: string }>(
      `select column_name as coluna from information_schema.columns
       where table_schema = $1 and table_name = $2 order by 1`,
      [schema, nome],
    );
    return rows.map((r) => r.coluna);
  }

  it("RN-13: lê o cadastro e as regiões, e nada mais de crp, audit, raw e staging", async () => {
    for (const tabela of await tabelas("crp", "audit", "raw", "staging")) {
      const le = tabela in CADASTRO_DA_GESTAO;
      expect(await pode("orv_cadastro", tabela, "SELECT"), tabela).toBe(le);
    }
    const r = await comoGestao(["select count(*)::int as n from crp.protocolos"]);
    expect(r.resultado).toEqual({ erro: expect.stringMatching(/permission denied/) });
  });

  it("RN-13: inclui e altera só as colunas de um cadastro vivo, e não apaga nada", async () => {
    for (const [tabela, { insere, altera }] of Object.entries(CADASTRO_DA_GESTAO)) {
      for (const coluna of await colunas(tabela)) {
        for (const [privilegio, lista] of [
          ["INSERT", insere],
          ["UPDATE", altera],
        ] as const) {
          const { rows } = await conexao.client.query<{ pode: boolean }>(
            "select has_column_privilege('orv_cadastro', $1, $2, $3) as pode",
            [tabela, coluna, privilegio],
          );
          expect(rows[0]!.pode, `${privilegio} ${tabela}.${coluna}`).toBe(
            (lista as readonly string[]).includes(coluna),
          );
        }
      }
    }
    for (const tabela of await tabelas("crp", "audit", "raw", "staging", "erp")) {
      const naTrilha = tabela === "audit.alteracoes_cadastro";
      const insere =
        naTrilha ||
        (tabela in CADASTRO_DA_GESTAO &&
          CADASTRO_DA_GESTAO[tabela as keyof typeof CADASTRO_DA_GESTAO].insere.length > 0);
      const { rows } = await conexao.client.query<{ pode: boolean }>(
        "select has_any_column_privilege('orv_cadastro', $1, 'INSERT') as pode",
        [tabela],
      );
      expect(rows[0]!.pode, `INSERT ${tabela}`).toBe(insere);
      for (const privilegio of ["DELETE", "TRUNCATE"]) {
        expect(await pode("orv_cadastro", tabela, privilegio), `${privilegio} ${tabela}`).toBe(
          false,
        );
      }
    }
  });

  it("RN-13: não alcança o protocolo, nem os campos das equipes (RN-09)", async () => {
    const r = await comoGestao([
      "update crp.protocolos set analista_central = 'Outro' where protocolo = 'RP-2026-0000001'",
    ]);
    expect(r.resultado).toEqual({ erro: expect.stringMatching(/permission denied/) });
  });

  it("RN-13: a inclusão de analista e de parceiro de fora vai para a trilha, com quem fez", async () => {
    const r = await comoGestao([
      "insert into crp.equipe (nome, equipe) values ('Analista Central 02', 'central')",
      "insert into crp.parceiros_fora (nome, nome_normalizado) values ('TRANSLUS CARGAS', 'TRANSLUS CARGAS')",
    ]);
    expect(r.resultado).toEqual({ linhas: [] });
    expect(r.trilha).toEqual([
      {
        usuario: "gestao:teste",
        tabela: "equipe",
        operacao: "inclusao",
        antes: null,
        depois: expect.objectContaining({ nome: "Analista Central 02", ativo: true }),
      },
      {
        usuario: "gestao:teste",
        tabela: "parceiros_fora",
        operacao: "inclusao",
        antes: null,
        depois: expect.objectContaining({ nome_normalizado: "TRANSLUS CARGAS" }),
      },
    ]);
  });

  it("RN-13: troca o analista do parceiro e tira o parceiro da carteira, com antes e depois", async () => {
    const r = await comoGestao([
      "insert into crp.equipe (nome, equipe) values ('Analista Central 02', 'central')",
      `update crp.parceiros_carteira set analista_central_id =
         (select id from crp.equipe where nome = 'Analista Central 02') where id = ${parceiroId}`,
      `update crp.parceiros_carteira set ativo = false where id = ${parceiroId}`,
    ]);
    expect(r.resultado).toEqual({ linhas: [] });
    const doParceiro = r.trilha.filter((t) => t["tabela"] === "parceiros_carteira");
    expect(doParceiro).toEqual([
      expect.objectContaining({
        operacao: "alteracao",
        antes: expect.objectContaining({ analista_central_id: centralId, ativo: true }),
        depois: expect.objectContaining({ analista_central_id: expect.any(Number), ativo: true }),
      }),
      expect.objectContaining({
        operacao: "alteracao",
        antes: expect.objectContaining({ ativo: true }),
        depois: expect.objectContaining({ ativo: false }),
      }),
    ]);
    expect(doParceiro[0]!["depois"]).not.toMatchObject({ analista_central_id: centralId });
  });

  it("RN-13: sem dizer quem fez, a alteração do cadastro é recusada", async () => {
    const r = await comoGestao(
      [`update crp.parceiros_carteira set ativo = false where id = ${parceiroId}`],
      { usuario: "" },
    );
    expect(r.resultado).toEqual({ erro: expect.stringMatching(/RN-13: .*quem a fez/) });
  });

  it("RN-13: o analista que responde por um parceiro ativo não fica inativo", async () => {
    const inativar = `update crp.equipe set ativo = false where id = ${centralId}`;
    expect((await comoGestao([inativar])).resultado).toEqual({
      erro: expect.stringMatching(/RN-13: Analista Central 01 ainda responde por 1 parceiro/),
    });
    const depoisDaSaida = await comoGestao([
      `update crp.parceiros_carteira set ativo = false where id = ${parceiroId}`,
      inativar,
    ]);
    expect(depoisDaSaida.resultado).toEqual({ linhas: [] });
  });

  it.each([
    ["o hub de outra região", "hub_r02", "central"],
    ["um analista da Central no lugar do hub", "central", "central"],
    ["um analista do hub no lugar da Central", "hub", "hub"],
    ["um analista inativo", "hub", "central_inativo"],
  ])("RN-13: o parceiro ativo não fica com %s, para nenhum papel", async (_caso, hub, central) => {
    const ids: Record<string, string> = {
      hub: String(hubId),
      central: String(centralId),
      hub_r02: "(select id from crp.equipe where nome = 'Analista Hub 02')",
      central_inativo: "(select id from crp.equipe where nome = 'Analista Central 09')",
    };
    const preparo = [
      "insert into crp.regioes (codigo, nome) values ('R02', 'Serra do Aruã')",
      "insert into crp.equipe (nome, equipe, regiao) values ('Analista Hub 02', 'hub', 'R02')",
      "insert into crp.equipe (nome, equipe, ativo) values ('Analista Central 09', 'central', false)",
    ];
    const incluir = `insert into crp.parceiros_carteira
        (nome, nome_normalizado, regiao, cidade_hub, analista_hub_id, analista_central_id)
        values ('NOVO PARCEIRO', 'NOVO PARCEIRO', 'R01', 'Vila Aruã', ${ids[hub]}, ${ids[central]})`;
    const trocar = `update crp.parceiros_carteira
        set analista_hub_id = ${ids[hub]}, analista_central_id = ${ids[central]} where id = ${parceiroId}`;
    for (const comando of [incluir, trocar]) {
      const r = await comoGestao([...preparo, comando], { papel: "orv_engine" });
      expect(r.resultado, comando).toEqual({ erro: expect.stringMatching(/RN-13: o analista/) });
    }
  });

  it("RN-13: a cidade do hub do parceiro é a de uma filial da região", async () => {
    const r = await comoGestao([
      `insert into crp.parceiros_carteira
        (nome, nome_normalizado, regiao, cidade_hub, analista_hub_id, analista_central_id)
        values ('NOVO PARCEIRO', 'NOVO PARCEIRO', 'R01', 'Lugar Nenhum', ${hubId}, ${centralId})`,
    ]);
    expect(r.resultado).toEqual({ erro: expect.stringMatching(/RN-13: a cidade do hub/) });
  });

  it("RN-11/RN-13: o alias da revisão de um aviso vai para a trilha, com quem fez", async () => {
    const r = await comoGestao([
      `insert into crp.parceiro_aliases (parceiro_id, nome, nome_normalizado)
        values (${parceiroId}, 'Transluz Cargas Ltd', 'TRANSLUZ CARGAS LTD')`,
    ]);
    expect(r.resultado).toEqual({ linhas: [] });
    expect(r.trilha).toEqual([
      {
        usuario: "gestao:teste",
        tabela: "parceiro_aliases",
        operacao: "inclusao",
        antes: null,
        depois: expect.objectContaining({
          parceiro_id: parceiroId,
          nome_normalizado: "TRANSLUZ CARGAS LTD",
        }),
      },
    ]);
  });

  it("RN-13: um nome tem um lugar só no cadastro: alias, carteira ou de fora", async () => {
    const alias = (nome: string) =>
      `insert into crp.parceiro_aliases (parceiro_id, nome, nome_normalizado)
        values (${parceiroId}, '${nome}', '${nome}')`;
    const daCarteira = await comoGestao([alias("TRANSLUZ CARGAS LTDA")]);
    expect(daCarteira.resultado).toEqual({
      erro: expect.stringMatching(/RN-13: .* não pode ser alias/),
    });
    const deFora = await comoGestao([
      "insert into crp.parceiros_fora (nome, nome_normalizado) values ('TRANSLUS', 'TRANSLUS')",
      alias("TRANSLUS"),
    ]);
    expect(deFora.resultado).toEqual({
      erro: expect.stringMatching(/RN-13: .* não pode ser alias/),
    });
    const foraDepois = await comoGestao([
      alias("TRANSLUS"),
      "insert into crp.parceiros_fora (nome, nome_normalizado) values ('TRANSLUS', 'TRANSLUS')",
    ]);
    expect(foraDepois.resultado).toEqual({ erro: expect.stringMatching(/RN-13: .* já é alias/) });
    // Para qualquer papel: nem o motor inclui na carteira um nome que já é alias.
    const motor = await comoGestao(
      [
        alias("TRANSLUS"),
        `insert into crp.parceiros_carteira
          (nome, nome_normalizado, regiao, cidade_hub, analista_hub_id, analista_central_id)
          values ('TRANSLUS', 'TRANSLUS', 'R01', 'Vila Aruã', ${hubId}, ${centralId})`,
      ],
      { papel: "orv_engine", usuario: "" },
    );
    expect(motor.resultado).toEqual({ erro: expect.stringMatching(/RN-13: .* já é alias/) });
  });

  it("RN-13: inclui parceiro na carteira com o cadastro certo, e o dono do banco não entra na trilha", async () => {
    const incluir = `insert into crp.parceiros_carteira
        (nome, nome_normalizado, regiao, cidade_hub, analista_hub_id, analista_central_id)
        values ('NOVO PARCEIRO', 'NOVO PARCEIRO', 'R01', 'Vila Aruã', ${hubId}, ${centralId})`;
    const gestao = await comoGestao([incluir]);
    expect(gestao.resultado).toEqual({ linhas: [] });
    expect(gestao.trilha).toEqual([expect.objectContaining({ operacao: "inclusao" })]);
    const motor = await comoGestao([incluir], { papel: "orv_engine", usuario: "" });
    expect(motor).toEqual({ resultado: { linhas: [] }, trilha: [] });
  });

  it("RN-13: o login da aplicação só alcança o cadastro com SET ROLE (membro sem herdar)", async () => {
    await conexao.client.exec(`
      do $$ begin
        if not exists (select 1 from pg_roles where rolname = 'login_da_gestao') then
          create role login_da_gestao;
        end if;
      end $$;
      grant orv_web to login_da_gestao;
      grant orv_cadastro to login_da_gestao with inherit false, set true;`);
    const inativar = `update crp.parceiros_carteira set ativo = false where id = ${parceiroId}`;
    const semSetRole = await comoGestao([inativar], { papel: "login_da_gestao" });
    expect(semSetRole.resultado).toEqual({ erro: expect.stringMatching(/permission denied/) });
    const comSetRole = await comoGestao(["set local role orv_cadastro", inativar], {
      papel: "login_da_gestao",
    });
    expect(comSetRole.resultado).toEqual({ linhas: [] });
    expect(comSetRole.trilha).toEqual([expect.objectContaining({ usuario: "gestao:teste" })]);
  });
});

describe("#96: VACUUM das tabelas da janela", () => {
  it("o motor tem MAINTAIN em raw, staging e audit.funil_linhas, inclusive nas tabelas que vierem depois", async () => {
    const janela = [...(await tabelas("raw", "staging")), "audit.funil_linhas"];
    expect(janela.length).toBeGreaterThanOrEqual(5);
    for (const tabela of janela) {
      expect(await pode("orv_engine", tabela, "MAINTAIN"), tabela).toBe(true);
      for (const papel of ["orv_web", "orv_readonly", "orv_simulacao"] as const) {
        expect(await pode(papel, tabela, "MAINTAIN"), `${papel} em ${tabela}`).toBe(false);
      }
    }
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

describe("orv_simulacao (ADR-0013)", () => {
  const CRP_QUE_A_SIMULACAO_LE = [
    "crp.parceiro_aliases",
    "crp.parceiros_carteira",
    "crp.parceiros_fora",
    "crp.protocolos",
  ];

  it("lê da CRP só o que o motor lê para simular, e não escreve nela", async () => {
    for (const tabela of await tabelas("crp")) {
      expect(await pode("orv_simulacao", tabela, "SELECT"), `SELECT ${tabela}`).toBe(
        CRP_QUE_A_SIMULACAO_LE.includes(tabela),
      );
      for (const privilegio of ["INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
        expect(await pode("orv_simulacao", tabela, privilegio), `${privilegio} ${tabela}`).toBe(
          false,
        );
      }
    }
    const r = await comoPapel(
      "orv_simulacao",
      "update crp.protocolos set estagio_hub = 'DEVOLVIDO' where protocolo = 'RP-2026-0000001'",
    );
    expect(r).toEqual({ erro: expect.stringMatching(/permission denied/) });
  });

  it("carrega o extrato em raw e staging e apaga só a janela, sem alterar nem truncar", async () => {
    for (const tabela of await tabelas("raw", "staging")) {
      for (const privilegio of ["SELECT", "INSERT", "DELETE"]) {
        expect(await pode("orv_simulacao", tabela, privilegio), `${privilegio} ${tabela}`).toBe(
          true,
        );
      }
      for (const privilegio of ["UPDATE", "TRUNCATE"]) {
        expect(await pode("orv_simulacao", tabela, privilegio), `${privilegio} ${tabela}`).toBe(
          false,
        );
      }
    }
  });

  it("em audit, abre e fecha a execução, insere o resto e só apaga o detalhe do funil", async () => {
    const INSERE = [
      "audit.avisos",
      "audit.execucoes",
      "audit.funil",
      "audit.funil_linhas",
      "audit.quebras_regra",
    ];
    for (const tabela of await tabelas("audit")) {
      expect(await pode("orv_simulacao", tabela, "SELECT"), `SELECT ${tabela}`).toBe(true);
      expect(await pode("orv_simulacao", tabela, "INSERT"), `INSERT ${tabela}`).toBe(
        INSERE.includes(tabela),
      );
      expect(await pode("orv_simulacao", tabela, "UPDATE"), `UPDATE ${tabela}`).toBe(
        AUDIT_COM_UPDATE.includes(tabela),
      );
      expect(await pode("orv_simulacao", tabela, "DELETE"), `DELETE ${tabela}`).toBe(
        tabela === "audit.funil_linhas",
      );
    }
  });
});

describe("raw e staging", () => {
  it.each(["orv_web", "orv_readonly", "orv_synth", "orv_cadastro"] as const)(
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

describe("demo (ADR-0004)", () => {
  /** O que cada papel pode em cada tabela do schema demo; tabela nova sem entrada aqui faz o teste falhar. */
  const NO_DEMO: Record<string, Partial<Record<Papel, string[]>>> = {
    // O UPDATE do orv_web é só na coluna contagem (abaixo), não na tabela. O motor e a simulação limpam as janelas
    // antigas em toda execução.
    "demo.limites": {
      orv_web: ["SELECT", "INSERT"],
      orv_engine: ["SELECT", "DELETE"],
      orv_simulacao: ["SELECT", "DELETE"],
    },
    // ADR-0013: o cache é da simulação, que lê e insere; a aplicação só lê. Ninguém altera nem apaga.
    "demo.simulacoes": {
      orv_web: ["SELECT"],
      orv_simulacao: ["SELECT", "INSERT"],
    },
  };

  it("a aplicação conta, o motor limpa, a simulação guarda o cache, e ninguém mais alcança o demo", async () => {
    expect(await tabelas("demo")).toEqual(Object.keys(NO_DEMO));
    for (const tabela of await tabelas("demo")) {
      for (const papel of PAPEIS) {
        for (const privilegio of ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
          expect(await pode(papel, tabela, privilegio), `${papel} ${privilegio} ${tabela}`).toBe(
            NO_DEMO[tabela]?.[papel]?.includes(privilegio) ?? false,
          );
        }
      }
    }
  });

  it("o UPDATE do orv_web no demo é só na contagem", async () => {
    const { rows } = await conexao.client.query<{ tabela: string; coluna: string }>(
      `select table_schema || '.' || table_name as tabela, column_name as coluna
       from information_schema.column_privileges
       where grantee = 'orv_web' and privilege_type = 'UPDATE' and table_schema = 'demo'`,
    );
    expect(rows).toEqual([{ tabela: "demo.limites", coluna: "contagem" }]);
  });

  it("orv_web soma a contagem com um upsert só; orv_web não apaga", async () => {
    const chave = "c".repeat(64);
    const upsert = `insert into demo.limites (acao, chave, janela_inicio) values ('edicao', '${chave}', '2026-01-05T12:00Z')
      on conflict (acao, chave, janela_inicio) do update set contagem = demo.limites.contagem + 1 returning contagem`;
    expect(await comoPapel("orv_web", upsert)).toEqual({ linhas: [{ contagem: 1 }] });
    expect(await comoPapel("orv_web", "delete from demo.limites")).toEqual({
      erro: expect.stringMatching(/permission denied/),
    });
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

  it("orv_operador (ADR-0014) lê o calendário e programa defeitos, e não alcança mais nada do erp", async () => {
    const NO_ERP: Record<string, string[]> = {
      "erp.calendario": ["SELECT"],
      "erp.defeitos_programados": ["SELECT", "INSERT", "DELETE"],
    };
    for (const tabela of await tabelas("erp")) {
      for (const privilegio of ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
        expect(await pode("orv_operador", tabela, privilegio), `${privilegio} ${tabela}`).toBe(
          NO_ERP[tabela]?.includes(privilegio) ?? false,
        );
      }
    }
    expect(await comoPapel("orv_operador", "select count(*) from erp.repasses")).toEqual({
      erro: expect.stringMatching(/permission denied/),
    });
  });

  it("orv_operador não alcança nenhum outro schema", async () => {
    for (const schema of ["crp", "audit", "raw", "staging", "demo"]) {
      for (const tabela of await tabelas(schema)) {
        for (const privilegio of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
          expect(await pode("orv_operador", tabela, privilegio), `${privilegio} ${tabela}`).toBe(
            false,
          );
        }
      }
    }
  });

  it.each(["orv_engine", "orv_web", "orv_readonly", "orv_cadastro", "orv_simulacao"] as const)(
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

  it.each(["orv_synth", "orv_cadastro", "orv_simulacao", "orv_operador"] as const)(
    "%s não alcança analytics",
    async (papel) => {
      for (const { nome } of await objetosDoAnalytics()) {
        expect(await pode(papel, nome, "SELECT"), nome).toBe(false);
      }
    },
  );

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
