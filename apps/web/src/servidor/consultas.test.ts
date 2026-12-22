import { ESTAGIO_DEVOLVIDO } from "@orvalia/db";
import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste } from "@orvalia/db/testing";
import { gravar } from "@orvalia/engine/execucao";
import { implantarCrp } from "@orvalia/synth";
import { simulacaoDeReferencia } from "@orvalia/synth/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lerPaginacao } from "../lib/paginacao.ts";
import {
  anosDoArquivo,
  consultarArquivo,
  consultarDevolucoes,
  consultarQuebras,
  situacoesDasDevolucoes,
  ultimaGravacao,
} from "./consultas.ts";

/**
 * As telas de consulta (#131) sobre a semente 42: implantação, um protocolo marcado DEVOLVIDO pelas duas equipes antes
 * da segunda gravação e outro só pelo hub depois dela. Cada tela tem que bater com a CRP e com as gravações.
 */
const TIMEOUT_MS = 600_000;
const TODAS = lerPaginacao({ tamanho: "100" });

let conexao: ConexaoPGlite;
const gravacoes: { dia: string; id: string }[] = [];
let devolvido: string;
let soNoHub: string;

const consultar = async <T = Record<string, unknown>>(texto: string, params: unknown[] = []) =>
  (await conexao.client.query<T>(texto, params)).rows;
const umNumero = async (texto: string, params: unknown[] = []) =>
  (await consultar<{ n: number }>(texto, params))[0]!.n;

const marcar = async (estagios: string) =>
  (
    await consultar<{ protocolo: string }>(
      `update crp.protocolos set ${estagios}
       where protocolo = (select protocolo from crp.protocolos where destino = 'acompanhamento'
                          and coalesce(estagio_hub, '') <> $1 and coalesce(estagio_central, '') <> $1
                          order by protocolo desc limit 1)
       returning protocolo`,
      [ESTAGIO_DEVOLVIDO],
    )
  )[0]!.protocolo;

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
  const ref = await simulacaoDeReferencia(2);
  await implantarCrp(conexao.db, ref.legado);
  for (const [i, dia] of ref.dias.entries()) {
    if (i === 1) devolvido = await marcar(`estagio_hub = $1, estagio_central = $1`);
    const r = await gravar(conexao.db, { dia: dia.dia, arquivo: dia.arquivo, texto: dia.csv });
    expect(r.situacao).toBe("gravada");
    gravacoes.push({ dia: dia.dia, id: r.execucaoId });
  }
  soNoHub = await marcar(`estagio_hub = $1`);
}, TIMEOUT_MS);

afterAll(() => conexao?.fechar());

describe("arquivo (#131, RN-06)", () => {
  it("todo protocolo no arquivo, e as guias por ano do depósito somam o total", async () => {
    const total = await umNumero(
      "select count(*)::int as n from crp.protocolos where destino = 'arquivo'",
    );
    expect(total).toBeGreaterThan(0);
    expect((await consultarArquivo(conexao.db, {}, TODAS)).total).toBe(total);
    const anos = await anosDoArquivo(conexao.db);
    expect(anos.reduce((s, a) => s + a.protocolos, 0)).toBe(total);
    for (const { ano, protocolos } of anos) {
      expect((await consultarArquivo(conexao.db, { ano }, TODAS)).total, String(ano)).toBe(
        protocolos,
      );
    }
  });

  it("o que a gravação mandou ao arquivo traz o dia e a gravação de origem", async () => {
    const ultima = gravacoes.at(-1)!;
    const enviados = await consultar<{ protocolo: string }>(
      `select distinct protocolo from audit.alteracoes
       where execucao_id = $1 and campo = 'destino' and depois = 'arquivo'`,
      [ultima.id],
    );
    expect(enviados.length).toBeGreaterThan(0);
    const { linhas } = await consultarArquivo(conexao.db, {}, lerPaginacao({ tamanho: "100" }));
    const porProtocolo = new Map(linhas.map((l) => [l.protocolo, l]));
    let conferidos = 0;
    for (const { protocolo } of enviados) {
      const linha = porProtocolo.get(protocolo);
      if (linha === undefined) continue;
      conferidos++;
      expect(linha).toMatchObject({
        chegouEm: ultima.dia,
        execucaoId: ultima.id,
        fase: "CONCLUIDO",
      });
      expect(linha.estagioCentral).toBe("FINALIZADO");
    }
    expect(conferidos).toBeGreaterThan(0);
  });
});

describe("devoluções (#131, RN-07)", () => {
  it("o devolvido pela gravação e o marcado só no hub, cada um na sua situação", async () => {
    const { linhas, total } = await consultarDevolucoes(conexao.db, {}, TODAS);
    expect(total).toBe(linhas.length);
    const ultima = gravacoes.at(-1)!;
    expect(linhas.find((l) => l.protocolo === devolvido)).toMatchObject({
      situacao: "devolvido",
      destino: "devolucao",
      chegouEm: ultima.dia,
      execucaoId: ultima.id,
    });
    expect(linhas.find((l) => l.protocolo === soNoHub)).toMatchObject({
      situacao: "marcado_no_hub",
      destino: "acompanhamento",
      chegouEm: null,
      execucaoId: null,
    });
    const situacoes = await situacoesDasDevolucoes(conexao.db);
    expect(Object.values(situacoes).reduce((s, n) => s + n, 0)).toBe(total);
    expect(
      (await consultarDevolucoes(conexao.db, { situacao: "marcado_no_hub" }, TODAS)).total,
    ).toBe(situacoes.marcado_no_hub);
  });
});

describe("quebras de regra (#131, RN-08)", () => {
  it("uma linha por protocolo e campo apontados pelas gravações, com a primeira e a última vez", async () => {
    // Os dois primeiros dias da semente 42 não trazem campo em branco: a quebra entra na trilha como o motor a
    // gravaria, na última gravação, numa linha do extrato.
    const ultima = gravacoes.at(-1)!;
    const [alvo] = await consultar<{ protocolo: string }>(
      "select protocolo from crp.protocolos where destino = 'acompanhamento' order by protocolo limit 1",
    );
    await consultar(
      `insert into audit.quebras_regra (execucao_id, protocolo, campo, origem, linha)
       values ($1, $2, 'status', 'extrato', 11)`,
      [ultima.id, alvo!.protocolo],
    );
    const esperado = await umNumero(
      `select count(*)::int as n from (
         select distinct q.protocolo, q.campo from audit.quebras_regra q
         join audit.execucoes e on e.id = q.execucao_id and e.modo = 'gravacao') x`,
    );
    const { linhas, total } = await consultarQuebras(conexao.db, {}, TODAS);
    expect(total).toBe(esperado);
    expect(linhas.find((l) => l.protocolo === alvo!.protocolo)).toMatchObject({
      campo: "status",
      desde: ultima.dia,
      execucaoId: ultima.id,
      ultimaVez: ultima.dia,
      origemUltima: "extrato",
      gravacoes: 1,
      emBrancoNaCrp: false,
    });
    expect(
      (await consultarQuebras(conexao.db, { campo: "area" }, TODAS)).linhas,
    ).not.toContainEqual(expect.objectContaining({ protocolo: alvo!.protocolo }));
    expect(await ultimaGravacao(conexao.db)).toBe(ultima.id);
  });
});

describe("filtros comuns (#131)", () => {
  it("região e parte do nome do parceiro contam igual ao banco", async () => {
    const [alvo] = await consultar<{ regiao: string; nome: string }>(
      `select p.regiao, pc.nome from crp.protocolos p join crp.parceiros_carteira pc on pc.id = p.parceiro_id
       where p.destino = 'arquivo' order by p.protocolo limit 1`,
    );
    const pedaco = alvo!.nome.slice(0, 5).toLowerCase();
    const esperado = await umNumero(
      `select count(*)::int as n from crp.protocolos p join crp.parceiros_carteira pc on pc.id = p.parceiro_id
       where p.destino = 'arquivo' and p.regiao = $1 and pc.nome ilike $2`,
      [alvo!.regiao, `%${pedaco}%`],
    );
    expect(
      (await consultarArquivo(conexao.db, { regiao: alvo!.regiao, parceiro: pedaco }, TODAS)).total,
    ).toBe(esperado);
  });
});
