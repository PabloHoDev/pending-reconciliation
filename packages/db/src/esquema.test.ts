import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ConexaoPGlite } from "./client.ts";
import {
  CAMPOS_OBRIGATORIOS,
  ORIGENS_DE_ALTERACAO,
  ORIGENS_DE_QUEBRA,
  PROBLEMAS,
  RESULTADOS_DO_FUNIL,
  TIPOS_DE_AVISO,
} from "./schema/dominio.ts";
import {
  alteracoes,
  execucoes,
  extratoLinhas,
  extratos,
  extratoStaging,
  filiais,
  funil,
  funilLinhas,
  membrosEquipe,
  problemas,
  parceirosCarteira,
  protocolos,
  protocolosHistorico,
  quebrasRegra,
  regioes,
} from "./schema/index.ts";
import { criarBancoDeTeste, TIMEOUT_BANCO_MS } from "./testing.ts";

let conexao: ConexaoPGlite;
let parceiroId: number;

/** Protocolo válido mínimo; cada teste sobrescreve só o que importa. */
function protocolo(
  sobrescrever: Partial<typeof protocolos.$inferInsert> = {},
): typeof protocolos.$inferInsert {
  return {
    protocolo: "RP-2026-0000001",
    base: "2026",
    regiao: "R01",
    praca: "Vila Aruã",
    parceiroId,
    area: "TRIAGEM_FINANCEIRA",
    status: "ABERTO",
    valor: "812.40",
    dataDeposito: "2026-02-03",
    dataInicio: "2026-02-05",
    ...sobrescrever,
  };
}

/** Postgres devolve o erro de constraint como `cause` do erro do Drizzle. */
async function erroDe(promessa: Promise<unknown>): Promise<string> {
  try {
    await promessa;
  } catch (e) {
    const causa = (e as { cause?: { message?: string } }).cause;
    return causa?.message ?? String(e);
  }
  throw new Error("era esperado um erro do banco");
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
  await conexao.db.delete(protocolosHistorico);
  await conexao.db.delete(protocolos);
  await conexao.db.delete(alteracoes);
  await conexao.db.delete(quebrasRegra);
  // As filhas antes de audit.execucoes; staging e as linhas do raw saem em cascata com o extrato.
  await conexao.db.delete(extratos);
  await conexao.db.delete(funil);
  await conexao.db.delete(funilLinhas);
  await conexao.db.delete(execucoes);
});

describe("migrations", () => {
  it("criam os schemas analytics, crp, audit, erp, raw e staging", async () => {
    const { rows } = await conexao.client.query<{ nspname: string }>(
      "select nspname from pg_namespace where nspname in ('analytics', 'crp', 'audit', 'erp', 'raw', 'staging') order by 1",
    );
    expect(rows.map((r) => r.nspname)).toEqual([
      "analytics",
      "audit",
      "crp",
      "erp",
      "raw",
      "staging",
    ]);
  });

  it("os enums do banco têm os códigos do domínio, na mesma ordem", async () => {
    const valores = async (tipo: string) =>
      (
        await conexao.client.query<{ v: string }>(
          "select unnest(enum_range(null::" + tipo + "))::text as v",
        )
      ).rows.map((r) => r.v);
    expect(await valores("staging.problema")).toEqual([...PROBLEMAS]);
    expect(await valores("audit.resultado_funil")).toEqual([...RESULTADOS_DO_FUNIL]);
    expect(await valores("audit.tipo_aviso")).toEqual([...TIPOS_DE_AVISO]);
    expect(await valores("audit.origem_alteracao")).toEqual([...ORIGENS_DE_ALTERACAO]);
    expect(await valores("audit.campo_obrigatorio")).toEqual([...CAMPOS_OBRIGATORIOS]);
    expect(await valores("audit.origem_quebra")).toEqual([...ORIGENS_DE_QUEBRA]);
  });
});

describe("crp.protocolos", () => {
  it("RN-04: o banco deriva a fase de área + status", async () => {
    const [linha] = await conexao.db
      .insert(protocolos)
      .values(protocolo({ area: "CONTAS_A_PAGAR", status: "ABERTO" }))
      .returning({ fase: protocolos.fase });
    expect(linha?.fase).toBe("CONCLUIDO");
  });

  it("RN-04: a fase acompanha a mudança de status", async () => {
    await conexao.db
      .insert(protocolos)
      .values(protocolo({ area: "RELACIONAMENTO_PARCEIRO", status: "ABERTO" }));
    const [linha] = await conexao.db
      .update(protocolos)
      .set({ status: "ENCERRADO" })
      .returning({ fase: protocolos.fase });
    expect(linha?.fase).toBe("CONCLUIDO");
  });

  it("RN-04: ninguém escreve a fase diretamente", async () => {
    const erro = await erroDe(
      conexao.client.query(
        `insert into crp.protocolos (protocolo, base, regiao, praca, parceiro_id, valor, data_deposito, data_inicio, fase)
         values ('RP-X', '2026', 'R01', 'Vila Aruã', $1, 10, '2026-01-10', '2026-01-10', 'CONCLUIDO')`,
        [parceiroId],
      ),
    );
    expect(erro).toMatch(/non-DEFAULT value into column "fase"/);
  });

  it("RN-08: área ou status em branco é aceito (para ser apontado) e cai em Em tratativa", async () => {
    const [linha] = await conexao.db
      .insert(protocolos)
      .values(protocolo({ area: null, status: null }))
      .returning({ fase: protocolos.fase });
    expect(linha?.fase).toBe("EM_TRATATIVA");
  });

  it("ADR-0003: um protocolo não existe em dois destinos", async () => {
    await conexao.db.insert(protocolos).values(protocolo());
    const erro = await erroDe(
      conexao.db.insert(protocolos).values(protocolo({ destino: "devolucao" })),
    );
    expect(erro).toMatch(/protocolos_pkey/);
  });

  it("RN-05/06: não existe arquivado sem data de conclusão", async () => {
    const erro = await erroDe(
      conexao.db.insert(protocolos).values(protocolo({ destino: "arquivo", dataConclusao: null })),
    );
    expect(erro).toMatch(/protocolos_arquivo_tem_conclusao/);
  });

  it("RN-02: a base precisa ser coerente com o ano do depósito", async () => {
    const erro = await erroDe(
      conexao.db.insert(protocolos).values(protocolo({ base: "2026", dataDeposito: "2025-11-20" })),
    );
    expect(erro).toMatch(/protocolos_base_coerente_com_deposito/);

    await expect(
      conexao.db
        .insert(protocolos)
        .values(protocolo({ base: "2024_2025", dataDeposito: "2025-11-20" })),
    ).resolves.toBeDefined();
  });

  it("recusa valor zero ou negativo", async () => {
    const erro = await erroDe(conexao.db.insert(protocolos).values(protocolo({ valor: "0" })));
    expect(erro).toMatch(/protocolos_valor_positivo/);
  });
});

describe("crp.equipe", () => {
  it("analista de hub tem região; da Central, não", async () => {
    const semRegiao = await erroDe(
      conexao.db.insert(membrosEquipe).values({ nome: "Hub sem região", equipe: "hub" }),
    );
    expect(semRegiao).toMatch(/equipe_regiao_do_hub/);

    const centralComRegiao = await erroDe(
      conexao.db
        .insert(membrosEquipe)
        .values({ nome: "Central com região", equipe: "central", regiao: "R01" }),
    );
    expect(centralComRegiao).toMatch(/equipe_regiao_do_hub/);
  });
});

describe("audit.execucoes", () => {
  const execucao = {
    diaNegocio: "2026-02-05",
    versaoMotor: "0.0.0",
    versaoRegras: "0.0.0",
  } as const;

  it("idempotência: só uma gravação concluída por dia de negócio", async () => {
    await conexao.db
      .insert(execucoes)
      .values({ ...execucao, modo: "gravacao", situacao: "gravada" });
    const erro = await erroDe(
      conexao.db
        .insert(execucoes)
        .values({ ...execucao, modo: "gravacao", situacao: "gravada_com_pendencia_painel" }),
    );
    expect(erro).toMatch(/execucoes_uma_gravacao_por_dia/);
  });

  it("idempotência: simulações e gravações recusadas não bloqueiam o dia", async () => {
    await conexao.db.insert(execucoes).values([
      { ...execucao, modo: "simulacao", situacao: "simulada" },
      { ...execucao, modo: "simulacao", situacao: "simulada" },
      { ...execucao, modo: "gravacao", situacao: "recusada" },
      { ...execucao, modo: "gravacao", situacao: "gravada" },
    ]);
    const { rows } = await conexao.client.query<{ n: number }>(
      "select count(*)::int as n from audit.execucoes",
    );
    expect(rows[0]?.n).toBe(4);
  });

  it("aceita só SHA-256 em hexadecimal minúsculo", async () => {
    const erro = await erroDe(
      conexao.db.insert(execucoes).values({ ...execucao, modo: "simulacao", extratoSha256: "abc" }),
    );
    expect(erro).toMatch(/execucoes_sha256_formato/);
  });
});

describe("analytics.dia_referencia (RN-10)", () => {
  const dia = async () =>
    (
      await conexao.client.query<{ dia: string | null }>(
        "select dia::text from analytics.dia_referencia",
      )
    ).rows;
  const execucao = { versaoMotor: "0.0.0", versaoRegras: "0.0.0" } as const;

  it("sem CRP implantada não há dia de referência, e o relógio real não entra (#102)", async () => {
    expect(await dia()).toEqual([{ dia: null }]);
  });

  it("antes da primeira gravação é o dia da implantação, não o relógio real (#102)", async () => {
    await conexao.db.insert(protocolos).values(protocolo());
    await conexao.db.insert(protocolosHistorico).values({
      protocolo: "RP-2026-0000001",
      area: "TRIAGEM_FINANCEIRA",
      status: "ABERTO",
      destino: "acompanhamento",
      validoDe: "2026-02-06",
    });
    await conexao.db
      .insert(execucoes)
      .values({ ...execucao, diaNegocio: "2026-02-09", modo: "simulacao", situacao: "simulada" });
    expect(await dia()).toEqual([{ dia: "2026-02-06" }]);
  });

  it("depois de gravar é o último dia gravado; simulação e recusa não contam", async () => {
    await conexao.db.insert(execucoes).values([
      { ...execucao, diaNegocio: "2026-02-09", modo: "gravacao", situacao: "gravada" },
      {
        ...execucao,
        diaNegocio: "2026-02-10",
        modo: "gravacao",
        situacao: "gravada_com_pendencia_painel",
      },
      { ...execucao, diaNegocio: "2026-02-11", modo: "gravacao", situacao: "recusada" },
      { ...execucao, diaNegocio: "2026-02-12", modo: "simulacao", situacao: "simulada" },
    ]);
    expect(await dia()).toEqual([{ dia: "2026-02-10" }]);
  });
});

describe("raw, staging e audit.funil", () => {
  const SHA = "a".repeat(64);

  async function carregar() {
    const [execucao] = await conexao.db
      .insert(execucoes)
      .values({
        diaNegocio: "2026-02-05",
        modo: "simulacao",
        versaoMotor: "0.0.0",
        versaoRegras: "0.0.0",
      })
      .returning({ id: execucoes.id });
    const [extrato] = await conexao.db
      .insert(extratos)
      .values({
        execucaoId: execucao!.id,
        diaNegocio: "2026-02-05",
        arquivo: "EXR_20260205.csv",
        sha256: SHA,
        cabecalho: ["PROTOCOLO", "VALOR"],
        linhas: 1,
      })
      .returning({ id: extratos.id });
    await conexao.db
      .insert(extratoLinhas)
      .values({ extratoId: extrato!.id, linha: 1, campos: ["RP-2026-0000001", "12,3"] });
    await conexao.db
      .insert(extratoStaging)
      .values({ extratoId: extrato!.id, linha: 1, protocolo: "RP-2026-0000001", valor: null });
    await conexao.db
      .insert(problemas)
      .values({ extratoId: extrato!.id, linha: 1, codigo: "valor_ilegivel" });
    return { execucaoId: execucao!.id, extratoId: extrato!.id };
  }

  const contar = async (tabela: string) =>
    (await conexao.client.query<{ n: number }>(`select count(*)::int as n from ${tabela}`)).rows[0]
      ?.n;

  it("RN-08: o campo ilegível fica nulo no staging e o problema fica ao lado", async () => {
    await carregar();
    const { rows } = await conexao.client.query(
      `select e.protocolo, e.valor, p.codigo from staging.extrato e
       join staging.problemas p using (extrato_id, linha)`,
    );
    expect(rows).toEqual([{ protocolo: "RP-2026-0000001", valor: null, codigo: "valor_ilegivel" }]);
  });

  it("a limpeza dos 7 dias apaga o extrato e leva junto as linhas, o staging e os problemas", async () => {
    await carregar();
    await conexao.db.delete(extratos);
    for (const tabela of ["raw.extrato_linhas", "staging.extrato", "staging.problemas"]) {
      expect(await contar(tabela), tabela).toBe(0);
    }
  });

  it("um extrato por execução e só SHA-256 em hexadecimal minúsculo", async () => {
    const { execucaoId } = await carregar();
    const base = {
      execucaoId,
      diaNegocio: "2026-02-05",
      arquivo: "EXR_20260205.csv",
      cabecalho: [],
      linhas: 0,
    };
    expect(await erroDe(conexao.db.insert(extratos).values({ ...base, sha256: SHA }))).toMatch(
      /extratos_execucao_id_unique/,
    );
    expect(await erroDe(conexao.db.insert(extratos).values({ ...base, sha256: "ABC" }))).toMatch(
      /extratos_sha256_formato/,
    );
  });

  it("RN-01: o funil guarda uma contagem por resultado e o resultado de cada linha", async () => {
    const { execucaoId } = await carregar();
    await conexao.db.insert(funil).values([
      { execucaoId, resultado: "novo", linhas: 1 },
      { execucaoId, resultado: "backlog", linhas: 0 },
    ]);
    await conexao.db
      .insert(funilLinhas)
      .values({ execucaoId, linha: 1, protocolo: "RP-2026-0000001", resultado: "novo" });
    expect(
      await erroDe(conexao.db.insert(funil).values({ execucaoId, resultado: "novo", linhas: 2 })),
    ).toMatch(/funil_execucao_id_resultado_pk/);
    expect(
      await erroDe(
        conexao.db.insert(funil).values({ execucaoId, resultado: "repetido", linhas: -1 }),
      ),
    ).toMatch(/funil_linhas_nao_negativas/);
  });
});

describe("crp.protocolos_historico (SCD2)", () => {
  const periodo = (
    sobrescrever: Partial<typeof protocolosHistorico.$inferInsert> = {},
  ): typeof protocolosHistorico.$inferInsert => ({
    protocolo: "RP-2026-0000001",
    area: "TRIAGEM_FINANCEIRA",
    status: "ABERTO",
    destino: "acompanhamento",
    validoDe: "2026-02-05",
    ...sobrescrever,
  });

  beforeEach(async () => {
    await conexao.db.insert(protocolos).values(protocolo());
  });

  it("RN-04: o período deriva a fase de área + status, como o protocolo", async () => {
    const [p] = await conexao.db
      .insert(protocolosHistorico)
      .values(periodo({ area: "CONTAS_A_PAGAR", status: "ENCERRADO", destino: "arquivo" }))
      .returning({ fase: protocolosHistorico.fase });
    expect(p?.fase).toBe("CONCLUIDO");
  });

  it("um protocolo tem no máximo um período aberto", async () => {
    await conexao.db.insert(protocolosHistorico).values(periodo());
    const erro = await erroDe(
      conexao.db.insert(protocolosHistorico).values(periodo({ validoDe: "2026-02-06" })),
    );
    expect(erro).toMatch(/protocolos_historico_um_periodo_aberto/);
  });

  it("fechar um período e abrir o seguinte no mesmo dia é a troca normal", async () => {
    await conexao.db
      .insert(protocolosHistorico)
      .values([
        periodo({ validoAte: "2026-02-09" }),
        periodo({ area: "AUDITORIA", validoDe: "2026-02-09" }),
      ]);
    const { rows } = await conexao.client.query<{ fase: string; valido_ate: string | null }>(
      `select fase::text, valido_ate::text from crp.protocolos_historico order by valido_de`,
    );
    expect(rows).toEqual([
      { fase: "TRIAGEM_FINANCEIRA", valido_ate: "2026-02-09" },
      { fase: "EM_AUDITORIA", valido_ate: null },
    ]);
  });

  it("o período termina depois de começar", async () => {
    const erro = await erroDe(
      conexao.db.insert(protocolosHistorico).values(periodo({ validoAte: "2026-02-05" })),
    );
    expect(erro).toMatch(/protocolos_historico_periodo_valido/);
  });

  it("só existe período de protocolo que existe", async () => {
    const erro = await erroDe(
      conexao.db.insert(protocolosHistorico).values(periodo({ protocolo: "RP-2026-9999999" })),
    );
    expect(erro).toMatch(/protocolos_historico_protocolo_protocolos_protocolo_fk/);
  });
});

describe("audit.alteracoes e audit.quebras_regra", () => {
  let execucaoId: string;

  beforeEach(async () => {
    const [e] = await conexao.db
      .insert(execucoes)
      .values({ diaNegocio: "2026-02-05", modo: "gravacao", versaoMotor: "0", versaoRegras: "0" })
      .returning({ id: execucoes.id });
    execucaoId = e!.id;
  });

  const alteracao = (
    sobrescrever: Partial<typeof alteracoes.$inferInsert> = {},
  ): typeof alteracoes.$inferInsert => ({
    origem: "motor",
    execucaoId,
    protocolo: "RP-2026-0000001",
    campo: "status",
    antes: "ABERTO",
    depois: "ENCERRADO",
    ...sobrescrever,
  });

  it("a alteração do motor traz a execução, e a do usuário traz quem editou", async () => {
    await conexao.db
      .insert(alteracoes)
      .values([
        alteracao(),
        alteracao({ origem: "usuario", execucaoId: null, usuario: "hub.r01", campo: "obs_hub" }),
      ]);
    for (const errada of [
      alteracao({ execucaoId: null }),
      alteracao({ usuario: "hub.r01" }),
      alteracao({ origem: "usuario", usuario: null, execucaoId: null }),
      alteracao({ origem: "usuario", usuario: "hub.r01" }),
    ]) {
      expect(await erroDe(conexao.db.insert(alteracoes).values(errada))).toMatch(
        /alteracoes_quem_alterou/,
      );
    }
  });

  it("só registra o que mudou, inclusive de e para vazio", async () => {
    await conexao.db
      .insert(alteracoes)
      .values([alteracao({ antes: null, depois: "x" }), alteracao({ antes: "x", depois: null })]);
    expect(
      await erroDe(conexao.db.insert(alteracoes).values(alteracao({ antes: "x", depois: "x" }))),
    ).toMatch(/alteracoes_mudou_algo/);
    expect(
      await erroDe(conexao.db.insert(alteracoes).values(alteracao({ antes: null, depois: null }))),
    ).toMatch(/alteracoes_mudou_algo/);
  });

  it("RN-08: a quebra vinda do extrato traz a linha; a da CRP, não", async () => {
    const quebra = { execucaoId, protocolo: "RP-2026-0000001", campo: "area" } as const;
    await conexao.db.insert(quebrasRegra).values([
      { ...quebra, origem: "extrato", linha: 7 },
      { ...quebra, origem: "crp" },
    ]);
    for (const errada of [
      { ...quebra, origem: "extrato" as const },
      { ...quebra, origem: "crp" as const, linha: 7 },
    ]) {
      expect(await erroDe(conexao.db.insert(quebrasRegra).values(errada))).toMatch(
        /quebras_regra_linha_do_extrato/,
      );
    }
  });
});
