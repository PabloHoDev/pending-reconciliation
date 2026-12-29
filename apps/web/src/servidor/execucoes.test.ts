import { ESTAGIO_DEVOLVIDO } from "@orvalia/db";
import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste } from "@orvalia/db/testing";
import { gravar, simular } from "@orvalia/engine/execucao";
import { implantarCrp } from "@orvalia/synth";
import { simulacaoDeReferencia } from "@orvalia/synth/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ABAS_DA_EXECUCAO, type AbaDaExecucao } from "../lib/execucoes.ts";
import { lerPaginacao } from "../lib/paginacao.ts";
import { consultarAba, lerExecucao, listarExecucoes, type Execucao } from "./execucoes.ts";

/**
 * A conferência da execução (#128) contra o que o motor contou: implantação da semente 42, três protocolos marcados
 * `DEVOLVIDO` pelas duas equipes (RN-07), o primeiro dia gravado e o segundo só simulado. Cada aba tem que bater com
 * as contagens de `audit.execucoes` e com as tabelas de `audit` da execução.
 */
const TIMEOUT_MS = 600_000;

let conexao: ConexaoPGlite;
let gravada: Execucao;
let simulada: Execucao;

const consultar = async <T = Record<string, unknown>>(texto: string, params: unknown[] = []) =>
  (await conexao.client.query<T>(texto, params)).rows;

const totalDa = async (execucao: Execucao, aba: AbaDaExecucao) =>
  (await consultarAba(conexao.db, execucao, aba, lerPaginacao({}))).total;

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
  const ref = await simulacaoDeReferencia(2);
  await implantarCrp(conexao.db, ref.legado);
  await consultar(
    `update crp.protocolos set estagio_hub = $1, estagio_central = $1
     where protocolo in (select protocolo from crp.protocolos where destino = 'acompanhamento'
                         order by protocolo limit 3)`,
    [ESTAGIO_DEVOLVIDO],
  );
  const [primeiro, segundo] = ref.dias as [(typeof ref.dias)[0], (typeof ref.dias)[0]];
  const r1 = await gravar(conexao.db, {
    dia: primeiro.dia,
    arquivo: primeiro.arquivo,
    texto: primeiro.csv,
  });
  const r2 = await simular(conexao.db, {
    dia: segundo.dia,
    arquivo: segundo.arquivo,
    texto: segundo.csv,
  });
  gravada = (await lerExecucao(conexao.db, r1.execucaoId))!;
  simulada = (await lerExecucao(conexao.db, r2.execucaoId))!;
}, TIMEOUT_MS);

afterAll(() => conexao?.fechar());

describe("abas da gravação batem com as contagens de audit (#128)", () => {
  it("a execução foi gravada e tem de tudo um pouco", () => {
    expect(gravada.situacao).toBe("gravada");
    const c = gravada.contagens;
    for (const chave of [
      "novos",
      "estados_atualizados",
      "estados_concluidos",
      "estados_para_arquivo",
    ]) {
      expect(c[chave], chave).toBeGreaterThan(0);
    }
    expect(c["estados_para_devolucao"]).toBe(3);
  });

  it.each([
    ["novos", "novos"],
    ["atualizacoes", "estados_atualizados"],
    ["conclusao", "estados_concluidos"],
    ["arquivo", "estados_para_arquivo"],
    ["devolucao", "estados_para_devolucao"],
  ] as const)(
    "RN-01..07: a aba %s tem uma linha por protocolo contado em %s",
    async (aba, chave) => {
      expect(await totalDa(gravada, aba)).toBe(gravada.contagens[chave]);
    },
  );

  it("RN-08: quebras de regra, uma linha por quebra gravada, dos protocolos contados", async () => {
    const [direto] = await consultar<{ quebras: number; protocolos: number }>(
      `select count(*)::int as quebras, count(distinct protocolo)::int as protocolos
       from audit.quebras_regra where execucao_id = $1`,
      [gravada.id],
    );
    expect(await totalDa(gravada, "quebras")).toBe(direto!.quebras);
    expect(direto!.protocolos).toBe(gravada.contagens["estados_quebras"]);
  });

  it("avisos: todos os da execução, um por tipo contado", async () => {
    const c = gravada.contagens;
    const contados =
      (c["avisos_ano_sem_base"] ?? 0) +
      (c["avisos_parceiro_parecido"] ?? 0) +
      (c["avisos_reaberto"] ?? 0) +
      (c["avisos_repetido"] ?? 0);
    expect(contados).toBeGreaterThan(0);
    expect(await totalDa(gravada, "avisos")).toBe(contados);
  });

  it("RN-01: descartados com motivo somam o funil menos os novos", async () => {
    const descartadas = gravada.funil
      .filter((f) => f.resultado !== "novo")
      .reduce((s, f) => s + f.linhas, 0);
    expect(descartadas).toBeGreaterThan(0);
    expect(await totalDa(gravada, "descartados")).toBe(descartadas);
    expect(gravada.funil.find((f) => f.resultado === "novo")?.linhas).toBe(
      gravada.contagens["novos"],
    );
  });

  it("por parceiro: a soma de cada coluna é o total da aba dela", async () => {
    const porParceiro = await consultarAba(conexao.db, gravada, "por-parceiro", null);
    const soma = (i: number) => porParceiro.linhas.reduce((s, l) => s + Number(l[i]), 0);
    expect(soma(2)).toBe(gravada.contagens["novos"]);
    expect(soma(3)).toBe(gravada.contagens["estados_atualizados"]);
    expect(soma(4)).toBe(gravada.contagens["estados_concluidos"]);
    expect(soma(5)).toBe(gravada.contagens["estados_para_arquivo"]);
    expect(soma(6)).toBe(gravada.contagens["estados_para_devolucao"]);
  });

  it("a página traz só o tamanho pedido, e o download traz tudo", async () => {
    const pagina = await consultarAba(
      conexao.db,
      gravada,
      "novos",
      lerPaginacao({ tamanho: "25" }),
    );
    const tudo = await consultarAba(conexao.db, gravada, "novos", null);
    expect(pagina.linhas.length).toBe(Math.min(25, tudo.total));
    expect(tudo.linhas).toHaveLength(tudo.total);
    expect(tudo.linhas.slice(0, pagina.linhas.length)).toEqual(pagina.linhas);
  });

  it("RN-07: a devolução são os três marcados DEVOLVIDO pelas duas equipes", async () => {
    const { linhas } = await consultarAba(conexao.db, gravada, "devolucao", null);
    const marcados = await consultar<{ protocolo: string }>(
      `select protocolo from crp.protocolos where destino = 'devolucao' order by protocolo`,
    );
    expect(linhas.map((l) => l[0])).toEqual(marcados.map((m) => m.protocolo));
  });

  it("resumo: as contagens e o funil da execução", async () => {
    const { linhas } = await consultarAba(conexao.db, gravada, "resumo", null);
    expect(linhas).toContainEqual(["Contagem: Novos", gravada.contagens["novos"]]);
    expect(linhas).toContainEqual(["Situação", "Gravada"]);
  });

  it("só a coluna em reais é de moeda, e o resumo mostra as datas como a tela (#240)", async () => {
    const resumo = await consultarAba(conexao.db, gravada, "resumo", null);
    expect(resumo.colunas.filter((c) => c.moeda)).toEqual([]);
    const [ano, mes, dia] = gravada.dia.split("-");
    expect(resumo.linhas).toContainEqual(["Dia de negócio", `${dia}/${mes}/${ano}`]);
    const inicio = resumo.linhas.find(([item]) => item === "Início")?.[1];
    expect(inicio).toMatch(/^\d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}$/);
    for (const aba of ["novos", "conclusao", "arquivo", "devolucao"] as const) {
      const { colunas } = await consultarAba(conexao.db, gravada, aba, lerPaginacao({}));
      expect(
        colunas.filter((c) => c.moeda).map((c) => c.titulo),
        aba,
      ).toEqual(["Valor (R$)"]);
    }
    for (const aba of ["atualizacoes", "por-parceiro"] as const) {
      const { colunas } = await consultarAba(conexao.db, gravada, aba, lerPaginacao({}));
      expect(
        colunas.filter((c) => c.moeda),
        aba,
      ).toEqual([]);
    }
  });
});

describe("simulação pela linha de comando: o que não foi gravado não vira lista", () => {
  it.each(["novos", "atualizacoes", "conclusao", "arquivo", "devolucao", "por-parceiro"] as const)(
    "a aba %s explica que a simulação de linha de comando não guarda a lista",
    async (aba) => {
      const conteudo = await consultarAba(conexao.db, simulada, aba, null);
      expect(conteudo).toMatchObject({ total: 0, linhas: [] });
      expect(conteudo.indisponivel).toMatch(/linha de comando, que não guarda a lista/);
    },
  );

  it("avisos, quebras e descartados da simulação ficam", async () => {
    expect(await totalDa(simulada, "descartados")).toBeGreaterThan(0);
    const [quebras] = await consultar<{ n: number }>(
      "select count(*)::int as n from audit.quebras_regra where execucao_id = $1",
      [simulada.id],
    );
    expect(await totalDa(simulada, "quebras")).toBe(quebras!.n);
  });
});

describe("histórico de execuções", () => {
  it("lista da mais recente para a mais antiga, com o modo e as contagens", async () => {
    const { linhas, total } = await listarExecucoes(conexao.db, lerPaginacao({}));
    expect(total).toBe(2);
    expect(linhas.map((l) => [l.modo, l.situacao])).toEqual([
      ["simulacao", "simulada"],
      ["gravacao", "gravada"],
    ]);
    expect(linhas[1]!.contagens).toEqual(gravada.contagens);
    expect(linhas[1]!.extratoSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("id que não existe não é execução", async () => {
    expect(await lerExecucao(conexao.db, "00000000-0000-4000-8000-000000000000")).toBeUndefined();
  });

  it("toda aba responde em toda execução, sem erro", async () => {
    for (const execucao of [gravada, simulada]) {
      for (const aba of ABAS_DA_EXECUCAO) {
        await expect(
          consultarAba(conexao.db, execucao, aba, lerPaginacao({})),
        ).resolves.toBeDefined();
      }
    }
  });
});
