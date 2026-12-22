import { ESTAGIO_DEVOLVIDO } from "@orvalia/db";
import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste, TIMEOUT_BANCO_MS } from "@orvalia/db/testing";
import { gravar } from "@orvalia/engine/execucao";
import { implantarCrp } from "@orvalia/synth";
import { simulacaoDeReferencia } from "@orvalia/synth/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lerPaginacao } from "../lib/paginacao.ts";
import { editarCampoDaEquipe } from "./autorizacao.ts";
import type { ContextoDaRequisicao } from "./edicao.ts";
import { consultarAba, lerExecucao } from "./execucoes.ts";
import { simularPelaTela, type ResultadoDaSimulacao } from "./simulacao.ts";

/**
 * "Simular agora" (#129) sobre a semente 42: dois dias gravados e um protocolo marcado `DEVOLVIDO` pelas duas equipes
 * depois da gravação. A simulação parte do extrato do último dia gravado e não pode mudar a CRP.
 */
const TIMEOUT_MS = 600_000;
const SEGREDO = "segredo-do-limite-de-teste-com-32-caracteres+";
// O relógio de verdade: toda execução do motor apaga as janelas do limite com mais de um dia (pelo relógio do banco).
const AGORA = Date.now();
const contexto = (ip: string, maximo = 5): ContextoDaRequisicao => ({
  ip,
  segredo: SEGREDO,
  limite: { maximo, janelaMs: 10 * 60_000 },
  agora: AGORA,
});

let conexao: ConexaoPGlite;
let diaGravado: string;
let devolvido: string;
let primeira: Extract<ResultadoDaSimulacao, { ok: true }>;

const consultar = async <T = Record<string, unknown>>(texto: string, params: unknown[] = []) =>
  (await conexao.client.query<T>(texto, params)).rows;

const umNumero = async (texto: string) => (await consultar<{ n: number }>(texto))[0]!.n;
const execucoes = () => umNumero("select count(*)::int as n from audit.execucoes");
const simulacoesContadas = () =>
  umNumero(
    "select coalesce(sum(contagem), 0)::int as n from demo.limites where acao = 'simulacao'",
  );
/** O retrato da CRP: protocolos, histórico e trilha. A simulação não pode mudar nenhum deles. */
const retratoDaCrp = async () =>
  (
    await consultar<{ r: string }>(
      `select md5(coalesce((select string_agg(p::text, '|' order by protocolo) from crp.protocolos p), '')) || ':' ||
              (select count(*) from crp.protocolos_historico) || ':' || (select count(*) from audit.alteracoes) as r`,
    )
  )[0]!.r;

/** Uma edição da equipe, como a tela faz: muda a assinatura do cache. */
async function editarObservacao(valor: string) {
  const [alvo] = await consultar<{ protocolo: string; versao: number }>(
    "select protocolo, versao from crp.protocolos where destino = 'acompanhamento' order by protocolo limit 1",
  );
  const r = await editarCampoDaEquipe(
    conexao.db,
    { persona: "central", emitidaEm: 0 },
    { protocolo: alvo!.protocolo, campo: "obsCentral", valor, versao: alvo!.versao },
    "persona Analista da Central, IP com hash 000000000000",
  );
  expect(r).toMatchObject({ ok: true });
}

async function simularOk(defeito: string, ctx: ContextoDaRequisicao = contexto("198.51.100.1")) {
  const r = await simularPelaTela(conexao.db, defeito, ctx);
  if (!r.ok) throw new Error(`A simulação não rodou: ${r.mensagem}`);
  return r;
}

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
  const ref = await simulacaoDeReferencia(2);
  await implantarCrp(conexao.db, ref.legado);
  for (const dia of ref.dias) {
    const r = await gravar(conexao.db, { dia: dia.dia, arquivo: dia.arquivo, texto: dia.csv });
    expect(r.situacao).toBe("gravada");
    diaGravado = dia.dia;
  }
  [{ protocolo: devolvido }] = (await consultar<{ protocolo: string }>(
    `update crp.protocolos set estagio_hub = $1, estagio_central = $1
     where protocolo = (select protocolo from crp.protocolos where destino = 'acompanhamento'
                        order by protocolo desc limit 1)
     returning protocolo`,
    [ESTAGIO_DEVOLVIDO],
  )) as [{ protocolo: string }];
}, TIMEOUT_MS);

afterAll(() => conexao?.fechar());

describe("Simular agora (#129)", () => {
  it(
    "RN-07: simula o último dia gravado como orv_simulacao, mostra a devolução e não muda a CRP",
    async () => {
      const antes = await retratoDaCrp();
      primeira = await simularOk("nenhum");
      expect(primeira.doCache).toBe(false);
      expect(await retratoDaCrp()).toBe(antes);

      const execucao = (await lerExecucao(conexao.db, primeira.execucaoId))!;
      expect(execucao).toMatchObject({ modo: "simulacao", situacao: "simulada", dia: diaGravado });
      // Tudo o que o extrato do dia trazia já está gravado: sobra o que a equipe marcou depois.
      expect(execucao.contagens["novos"]).toBe(0);
      expect(execucao.contagens["estados_para_devolucao"]).toBe(1);

      const devolucao = await consultarAba(conexao.db, execucao, "devolucao", lerPaginacao({}));
      expect(devolucao.indisponivel).toBeUndefined();
      expect(devolucao.linhas.map((l) => l[0])).toEqual([devolvido]);
      const porParceiro = await consultarAba(conexao.db, execucao, "por-parceiro", null);
      expect(porParceiro.linhas.reduce((s, l) => s + Number(l[6]), 0)).toBe(1);
    },
    TIMEOUT_MS,
  );

  it(
    "a mesma simulação sem edição nova sai do cache: sem execução nova e sem gastar a cota",
    async () => {
      const [n, cota] = [await execucoes(), await simulacoesContadas()];
      const r = await simularOk("nenhum", contexto("198.51.100.2"));
      expect(r).toEqual({ ok: true, execucaoId: primeira.execucaoId, doCache: true });
      expect(await execucoes()).toBe(n);
      expect(await simulacoesContadas()).toBe(cota);
    },
    TIMEOUT_MS,
  );

  it(
    "uma edição das equipes invalida o cache: a simulação roda de novo",
    async () => {
      await editarObservacao("cobrado por telefone");
      const r = await simularOk("nenhum");
      expect(r.doCache).toBe(false);
      expect(r.execucaoId).not.toBe(primeira.execucaoId);
    },
    TIMEOUT_MS,
  );

  it(
    "seção 4: o extrato filtrado é recusado pela trava, com o motivo na execução",
    async () => {
      const r = await simularOk("extrato_filtrado");
      const execucao = (await lerExecucao(conexao.db, r.execucaoId))!;
      expect(execucao.situacao).toBe("recusada");
      expect(execucao.mensagem).toMatch(/3000 linhas, abaixo do mínimo de 20000: parece filtrado/);
      const novos = await consultarAba(conexao.db, execucao, "novos", lerPaginacao({}));
      expect(novos.indisponivel).toMatch(/parou antes de calcular/);
    },
    TIMEOUT_MS,
  );

  it(
    "seção 4: o extrato velho é recusado pela trava do dia",
    async () => {
      const r = await simularOk("extrato_velho");
      const execucao = (await lerExecucao(conexao.db, r.execucaoId))!;
      expect(execucao).toMatchObject({ situacao: "recusada", dia: diaGravado });
      expect(execucao.mensagem).toMatch(
        new RegExp(`não de ${diaGravado}: extrato velho ou de outro dia`),
      );
    },
    TIMEOUT_MS,
  );

  it("pedido malformado é recusado antes do cache e da cota", async () => {
    const cota = await simulacoesContadas();
    for (const defeito of ["", "nada", null, 1, "nenhum'--"]) {
      expect(await simularPelaTela(conexao.db, defeito, contexto("198.51.100.3"))).toMatchObject({
        ok: false,
        motivo: "pedido",
      });
    }
    expect(await simulacoesContadas()).toBe(cota);
  });

  it(
    "ADR-0004: o limite por IP vale para a simulação que roda; o cache não conta",
    async () => {
      await editarObservacao("cobrado por e-mail");
      const ip = "198.51.100.4";
      expect((await simularPelaTela(conexao.db, "nenhum", contexto(ip, 1))).ok).toBe(true);
      // O mesmo pedido sai do cache, mesmo sem cota.
      expect(await simularPelaTela(conexao.db, "nenhum", contexto(ip, 1))).toMatchObject({
        ok: true,
        doCache: true,
      });
      expect(await simularPelaTela(conexao.db, "extrato_filtrado", contexto(ip, 1))).toMatchObject({
        ok: false,
        motivo: "limite",
        mensagem: expect.stringMatching(/Tente de novo em \d+ s/),
      });
      // Outro endereço continua simulando.
      expect(
        (await simularPelaTela(conexao.db, "extrato_filtrado", contexto("198.51.100.5", 1))).ok,
      ).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    "sem o segredo do limite, a simulação nova fica indisponível",
    async () => {
      await editarObservacao("aguardando retorno");
      expect(
        await simularPelaTela(conexao.db, "nenhum", {
          ...contexto("198.51.100.6"),
          segredo: undefined,
        }),
      ).toMatchObject({ ok: false, motivo: "indisponivel" });
    },
    TIMEOUT_MS,
  );
});

describe("Simular agora sem dia gravado (#129)", () => {
  let vazio: ConexaoPGlite;

  beforeAll(async () => {
    vazio = await criarBancoDeTeste();
  }, TIMEOUT_BANCO_MS);

  afterAll(() => vazio?.fechar());

  it("explica que a simulação parte do extrato da última gravação", async () => {
    expect(await simularPelaTela(vazio.db, "nenhum", contexto("198.51.100.7"))).toMatchObject({
      ok: false,
      motivo: "sem_extrato",
      mensagem: expect.stringMatching(/extrato da última gravação/),
    });
  });
});
