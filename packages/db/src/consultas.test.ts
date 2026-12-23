import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ConexaoPGlite } from "./client.ts";
import { ESTAGIO_DEVOLVIDO } from "./schema/dominio.ts";
import { criarBancoDeTeste, TIMEOUT_BANCO_MS } from "./testing.ts";

/**
 * As views das telas de consulta (#131, migration `0022`) contra o domínio: o arquivo (RN-06), as devoluções (RN-07) e
 * as quebras de regra (RN-08). Cada protocolo do cenário tem o histórico (SCD2) que o motor teria gravado.
 */

let conexao: ConexaoPGlite;
let execucao1: string;
let execucao2: string;

const consultar = async <T = Record<string, unknown>>(texto: string, params: unknown[] = []) =>
  (await conexao.client.query<T>(texto, params)).rows;

/** Um protocolo com o estado de agora e os períodos do histórico, do mais antigo ao aberto. */
async function protocolo(
  id: string,
  agora: {
    destino: string;
    area: string | null;
    status: string | null;
    deposito?: string;
    conclusao?: string;
    hub?: string;
    central?: string;
  },
  periodos: {
    de: string;
    area: string | null;
    status: string | null;
    destino: string;
    execucao: string | null;
  }[],
) {
  await consultar(
    `insert into crp.protocolos (protocolo, destino, base, regiao, praca, parceiro_id, area, status, valor,
       data_deposito, data_inicio, data_conclusao, estagio_hub, estagio_central)
     values ($1, $2, case when extract(year from $5::date) = 2026 then '2026' else '2024_2025' end::crp.base, 'R01', 'Vila Aruã', (select id from crp.parceiros_carteira limit 1), $3, $4, 100,
       $5, '2026-01-02', $6, $7, $8)`,
    [
      id,
      agora.destino,
      agora.area,
      agora.status,
      agora.deposito ?? "2026-01-02",
      agora.conclusao ?? null,
      agora.hub ?? null,
      agora.central ?? null,
    ],
  );
  for (const [i, p] of periodos.entries()) {
    const ate = periodos[i + 1]?.de ?? null;
    await consultar(
      `insert into crp.protocolos_historico (protocolo, area, status, destino, valido_de, valido_ate, execucao_id)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [id, p.area, p.status, p.destino, p.de, ate, p.execucao],
    );
  }
}

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
  await consultar("insert into crp.regioes (codigo, nome) values ('R01', 'Vale do Aruã')");
  await consultar(
    "insert into crp.filiais (codigo, regiao, cidade) values ('F001', 'R01', 'Vila Aruã')",
  );
  await consultar(
    `insert into crp.equipe (nome, equipe, regiao) values ('Analista Hub 01', 'hub', 'R01'), ('Analista Central 01', 'central', null)`,
  );
  await consultar(
    `insert into crp.parceiros_carteira (nome, nome_normalizado, regiao, cidade_hub, analista_hub_id, analista_central_id)
     select 'TRANSLUZ CARGAS LTDA', 'TRANSLUZ CARGAS LTDA', 'R01', 'Vila Aruã',
       (select id from crp.equipe where equipe = 'hub'), (select id from crp.equipe where equipe = 'central')`,
  );
  const execucao = async (dia: string) =>
    (
      await consultar<{ id: string }>(
        `insert into audit.execucoes (dia_negocio, modo, situacao, versao_motor, versao_regras)
         values ($1, 'gravacao', 'gravada', 'teste', 'teste') returning id`,
        [dia],
      )
    )[0]!.id;
  execucao1 = await execucao("2026-01-05");
  execucao2 = await execucao("2026-01-06");

  // RN-06: concluído no dia 06, levado ao arquivo de 2025 (o ano do depósito).
  await protocolo(
    "RP-2025-0000001",
    {
      destino: "arquivo",
      area: "CONFERENCIA_PAGAMENTOS",
      status: "ENCERRADO",
      deposito: "2025-12-20",
      conclusao: "2026-01-06",
      hub: "DOSSIÊ ENVIADO",
      central: "FINALIZADO",
    },
    [
      {
        de: "2026-01-02",
        area: "RELACIONAMENTO_PARCEIRO",
        status: "ABERTO",
        destino: "acompanhamento",
        execucao: null,
      },
      {
        de: "2026-01-06",
        area: "CONFERENCIA_PAGAMENTOS",
        status: "ENCERRADO",
        destino: "arquivo",
        execucao: execucao2,
      },
    ],
  );
  // RN-07: devolvido pela gravação do dia 05; marcado nos dois (a próxima gravação leva); marcado só no hub.
  await protocolo(
    "RP-2026-0000002",
    {
      destino: "devolucao",
      area: "RELACIONAMENTO_PARCEIRO",
      status: "ABERTO",
      hub: ESTAGIO_DEVOLVIDO,
      central: ESTAGIO_DEVOLVIDO,
    },
    [
      {
        de: "2026-01-02",
        area: "RELACIONAMENTO_PARCEIRO",
        status: "ABERTO",
        destino: "acompanhamento",
        execucao: null,
      },
      {
        de: "2026-01-05",
        area: "RELACIONAMENTO_PARCEIRO",
        status: "ABERTO",
        destino: "devolucao",
        execucao: execucao1,
      },
    ],
  );
  await protocolo(
    "RP-2026-0000003",
    {
      destino: "acompanhamento",
      area: "RELACIONAMENTO_PARCEIRO",
      status: "ABERTO",
      hub: ESTAGIO_DEVOLVIDO,
      central: ESTAGIO_DEVOLVIDO,
    },
    [
      {
        de: "2026-01-02",
        area: "RELACIONAMENTO_PARCEIRO",
        status: "ABERTO",
        destino: "acompanhamento",
        execucao: null,
      },
    ],
  );
  await protocolo(
    "RP-2026-0000004",
    {
      destino: "acompanhamento",
      area: "RELACIONAMENTO_PARCEIRO",
      status: "ABERTO",
      hub: ESTAGIO_DEVOLVIDO,
      central: "AJUSTE NO ERP",
    },
    [
      {
        de: "2026-01-02",
        area: "RELACIONAMENTO_PARCEIRO",
        status: "ABERTO",
        destino: "acompanhamento",
        execucao: null,
      },
    ],
  );
  await consultar(
    `insert into audit.alteracoes (origem, usuario, protocolo, campo, antes, depois, em)
     values ('usuario', 'persona de teste', 'RP-2026-0000004', 'estagio_hub', null, 'DEVOLVIDO', '2026-01-07T12:00Z')`,
  );
  // RN-08: a área de 05 veio em branco no extrato do dia 05 (a CRP manteve o valor) e ficou em branco na CRP no dia 06;
  // o status de 06 só uma simulação apontou, e simulação não conta.
  await protocolo(
    "RP-2026-0000005",
    { destino: "acompanhamento", area: null, status: "RECUSADO" },
    [
      {
        de: "2026-01-02",
        area: "RELACIONAMENTO_PARCEIRO",
        status: "ABERTO",
        destino: "acompanhamento",
        execucao: null,
      },
      {
        de: "2026-01-06",
        area: null,
        status: "RECUSADO",
        destino: "acompanhamento",
        execucao: execucao2,
      },
    ],
  );
  await protocolo(
    "RP-2026-0000006",
    { destino: "acompanhamento", area: "RELACIONAMENTO_PARCEIRO", status: "ABERTO" },
    [
      {
        de: "2026-01-02",
        area: "RELACIONAMENTO_PARCEIRO",
        status: "ABERTO",
        destino: "acompanhamento",
        execucao: null,
      },
    ],
  );
  const [{ id: simulacao }] = (await consultar<{ id: string }>(
    `insert into audit.execucoes (dia_negocio, modo, situacao, versao_motor, versao_regras)
     values ('2026-01-07', 'simulacao', 'simulada', 'teste', 'teste') returning id`,
  )) as [{ id: string }];
  await consultar(
    `insert into audit.quebras_regra (execucao_id, protocolo, campo, origem, linha) values
       ($1, 'RP-2026-0000005', 'area', 'extrato', 7),
       ($2, 'RP-2026-0000005', 'area', 'crp', null),
       ($3, 'RP-2026-0000006', 'status', 'extrato', 3)`,
    [execucao1, execucao2, simulacao],
  );
}, TIMEOUT_BANCO_MS);

afterAll(() => conexao?.fechar());

/** Lê como a aplicação, que é quem usa as views. */
async function comoOrvWeb(texto: string) {
  let linhas: Record<string, unknown>[] = [];
  await conexao.client.transaction(async (tx) => {
    await tx.query("set local role orv_web");
    linhas = (await tx.query<Record<string, unknown>>(texto)).rows;
  });
  return linhas;
}

describe("crp.v_arquivo (#131)", () => {
  it("RN-06: o concluído no arquivo do ano do depósito, com o dia e a gravação que o trouxeram", async () => {
    expect(
      await comoOrvWeb(
        `select protocolo, ano_deposito, parceiro, chegou_em::text, execucao_id::text, estagio_central from crp.v_arquivo`,
      ),
    ).toEqual([
      {
        protocolo: "RP-2025-0000001",
        ano_deposito: 2025,
        parceiro: "TRANSLUZ CARGAS LTDA",
        chegou_em: "2026-01-06",
        execucao_id: execucao2,
        estagio_central: "FINALIZADO",
      },
    ]);
  });
});

describe("crp.v_devolucoes (#131)", () => {
  it("RN-07: o devolvido, o marcado nos dois à espera da gravação e o marcado em um estágio só", async () => {
    expect(
      await comoOrvWeb(
        `select protocolo, situacao, destino::text, chegou_em::text, execucao_id::text, marcado_em
         from crp.v_devolucoes order by protocolo`,
      ),
    ).toEqual([
      {
        protocolo: "RP-2026-0000002",
        situacao: "devolvido",
        destino: "devolucao",
        chegou_em: "2026-01-05",
        execucao_id: execucao1,
        marcado_em: null,
      },
      {
        protocolo: "RP-2026-0000003",
        situacao: "marcado_nos_dois",
        destino: "acompanhamento",
        chegou_em: null,
        execucao_id: null,
        marcado_em: null,
      },
      {
        protocolo: "RP-2026-0000004",
        situacao: "marcado_no_hub",
        destino: "acompanhamento",
        chegou_em: null,
        execucao_id: null,
        marcado_em: new Date("2026-01-07T12:00Z"),
      },
    ]);
  });
});

describe("crp.v_quebras_regra (#131)", () => {
  it("RN-08: cada campo apontado pelas gravações, desde a primeira, com a última vez e se segue em branco", async () => {
    expect(
      await comoOrvWeb(
        `select protocolo, campo, desde::text, execucao_id::text, ultima_vez::text, origem_ultima, gravacoes,
           em_branco_na_crp
         from crp.v_quebras_regra order by protocolo, campo`,
      ),
    ).toEqual([
      {
        protocolo: "RP-2026-0000005",
        campo: "area",
        desde: "2026-01-05",
        execucao_id: execucao1,
        ultima_vez: "2026-01-06",
        origem_ultima: "crp",
        gravacoes: 2,
        em_branco_na_crp: true,
      },
    ]);
  });
});

describe("permissões das views (#131)", () => {
  it.each(["crp.v_arquivo", "crp.v_devolucoes", "crp.v_quebras_regra"])(
    "%s: a aplicação e o motor leem; o orv_readonly, que não lê a CRP, não lê a view",
    async (view) => {
      const pode = async (papel: string, privilegio: string) =>
        (
          await consultar<{ pode: boolean }>("select has_table_privilege($1, $2, $3) as pode", [
            papel,
            view,
            privilegio,
          ])
        )[0]!.pode;
      expect(await pode("orv_web", "SELECT")).toBe(true);
      expect(await pode("orv_engine", "SELECT")).toBe(true);
      for (const papel of [
        "orv_readonly",
        "orv_synth",
        "orv_cadastro",
        "orv_simulacao",
        "orv_operador",
      ]) {
        expect(await pode(papel, "SELECT"), papel).toBe(false);
      }
      for (const privilegio of ["INSERT", "UPDATE", "DELETE"]) {
        expect(await pode("orv_web", privilegio), privilegio).toBe(false);
      }
    },
  );
});
