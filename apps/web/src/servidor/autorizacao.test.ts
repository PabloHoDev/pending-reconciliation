import { ESTAGIO_DEVOLVIDO, schema } from "@orvalia/db";
import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste, TIMEOUT_BANCO_MS } from "@orvalia/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Sessao } from "../lib/personas.ts";
import { CAMPOS_EDITAVEIS } from "../lib/personas.ts";
import {
  atribuicaoDoCampo,
  autorDaEdicao,
  editarCampoDaEquipe,
  type Pedido,
} from "./autorizacao.ts";

const { regioes, filiais, membrosEquipe, parceirosCarteira, protocolos } = schema;

const HUB_R03: Sessao = { persona: "hub", regiao: "R03", emitidaEm: 0 };
const CENTRAL: Sessao = { persona: "central", emitidaEm: 0 };
const GESTAO: Sessao = { persona: "gestao", emitidaEm: 0 };

/** O HMAC do IP já calculado (`limite.ts`): a autorização só recebe a chave, nunca o IP. */
const CHAVE_DO_IP = "3f2a9c1b0d4e".padEnd(64, "0");

let conexao: ConexaoPGlite;

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
  const { db } = conexao;
  await db.insert(regioes).values([
    { codigo: "R03", nome: "Região Três" },
    { codigo: "R05", nome: "Região Cinco" },
  ]);
  await db.insert(filiais).values([
    { codigo: "F003", regiao: "R03", cidade: "Cidade Três" },
    { codigo: "F005", regiao: "R05", cidade: "Cidade Cinco" },
  ]);
  const membros = await db
    .insert(membrosEquipe)
    .values([
      { nome: "Hub Três", equipe: "hub", regiao: "R03" },
      { nome: "Hub Cinco", equipe: "hub", regiao: "R05" },
      { nome: "Central Um", equipe: "central" },
      { nome: "Central Inativa", equipe: "central", ativo: false },
    ])
    .returning({ id: membrosEquipe.id, nome: membrosEquipe.nome });
  const id = (nome: string) => membros.find((m) => m.nome === nome)!.id;
  const parceiros = await db
    .insert(parceirosCarteira)
    .values(
      (["R03", "R05"] as const).map((regiao) => {
        const sufixo = regiao === "R03" ? "Três" : "Cinco";
        return {
          nome: `PARCEIRO ${regiao}`,
          nomeNormalizado: `PARCEIRO ${regiao}`,
          regiao,
          cidadeHub: `Cidade ${sufixo}`,
          analistaHubId: id(`Hub ${sufixo}`),
          analistaCentralId: id("Central Um"),
        };
      }),
    )
    .returning({ id: parceirosCarteira.id, regiao: parceirosCarteira.regiao });
  parceiroDe = Object.fromEntries(parceiros.map((p) => [p.regiao, p.id]));
}, TIMEOUT_BANCO_MS);

let parceiroDe: Record<string, number> = {};

afterAll(() => conexao?.fechar());

beforeEach(async () => {
  const { db } = conexao;
  await conexao.client.query("delete from audit.alteracoes");
  await db.delete(protocolos);
  const base = {
    base: "2026" as const,
    area: "RELACIONAMENTO_PARCEIRO" as const,
    status: "ABERTO" as const,
    valor: "812.40",
    dataDeposito: "2026-02-03",
    dataInicio: "2026-02-05",
  };
  await db.insert(protocolos).values([
    {
      ...base,
      protocolo: "RP-R03",
      regiao: "R03",
      praca: "Cidade Três",
      parceiroId: parceiroDe.R03!,
    },
    {
      ...base,
      protocolo: "RP-R05",
      regiao: "R05",
      praca: "Cidade Cinco",
      parceiroId: parceiroDe.R05!,
    },
    {
      ...base,
      protocolo: "RP-R03-ARQ",
      regiao: "R03",
      praca: "Cidade Três",
      parceiroId: parceiroDe.R03!,
      destino: "arquivo",
      area: "CONTAS_A_PAGAR",
      dataConclusao: "2026-02-10",
    },
  ]);
}, TIMEOUT_BANCO_MS);

/** O protocolo inteiro, para provar que uma recusa não mudou nada. */
async function protocolo(id: string) {
  const [linha] = await conexao.db.select().from(protocolos).where(eq(protocolos.protocolo, id));
  return linha!;
}

const editar = (sessao: Sessao | undefined, pedido: Pedido) =>
  editarCampoDaEquipe(
    conexao.db,
    sessao,
    pedido,
    sessao === undefined ? "ninguém" : autorDaEdicao(sessao, CHAVE_DO_IP),
  );

/** A trilha das equipes (origem `usuario`), em ordem. */
async function trilha() {
  const { rows } = await conexao.client.query(
    `select usuario, protocolo, campo, antes, depois from audit.alteracoes
     where origem = 'usuario' order by id`,
  );
  return rows;
}

describe("autorização da edição no servidor (ADR-0004, item 4)", () => {
  it("RN-09: o hub da R03 edita o estágio do hub num protocolo da R03, e a versão sobe", async () => {
    const antes = await protocolo("RP-R03");
    const resultado = await editar(HUB_R03, {
      protocolo: "RP-R03",
      campo: "estagioHub",
      valor: "EM ANÁLISE",
      versao: antes.versao,
    });
    expect(resultado).toEqual({ ok: true, versao: antes.versao + 1 });
    expect((await protocolo("RP-R03")).estagioHub).toBe("EM ANÁLISE");
  });

  it("RN-09: IDOR — o hub da R03 troca o identificador para um protocolo da R05 e é recusado, sem mudança no banco", async () => {
    const antes = await protocolo("RP-R05");
    const resultado = await editar(HUB_R03, {
      protocolo: "RP-R05",
      campo: "estagioHub",
      valor: ESTAGIO_DEVOLVIDO,
      versao: antes.versao,
    });
    expect(resultado).toMatchObject({ ok: false, motivo: "protocolo_nao_encontrado" });
    expect(await protocolo("RP-R05")).toEqual(antes);
  });

  it("RN-09: protocolo de outra região e protocolo inexistente recebem a mesma recusa", async () => {
    const outraRegiao = await editar(HUB_R03, {
      protocolo: "RP-R05",
      campo: "obsHub",
      valor: "x",
      versao: 1,
    });
    const inexistente = await editar(HUB_R03, {
      protocolo: "RP-NAO-EXISTE",
      campo: "obsHub",
      valor: "x",
      versao: 1,
    });
    expect(outraRegiao).toEqual(inexistente);
  });

  it("RN-09: a Central edita os campos dela em qualquer região", async () => {
    for (const id of ["RP-R03", "RP-R05"]) {
      const { versao } = await protocolo(id);
      expect(
        await editar(CENTRAL, { protocolo: id, campo: "obsCentral", valor: "cobrado", versao }),
      ).toMatchObject({ ok: true });
    }
  });

  it("RN-09: nenhuma persona edita o campo da outra equipe", async () => {
    const antes = await protocolo("RP-R03");
    expect(
      await editar(HUB_R03, {
        protocolo: "RP-R03",
        campo: "estagioCentral",
        valor: "EM ANÁLISE",
        versao: antes.versao,
      }),
    ).toMatchObject({ ok: false, motivo: "campo_de_outra_equipe" });
    expect(
      await editar(CENTRAL, {
        protocolo: "RP-R03",
        campo: "obsHub",
        valor: "x",
        versao: antes.versao,
      }),
    ).toMatchObject({ ok: false, motivo: "campo_de_outra_equipe" });
    expect(await protocolo("RP-R03")).toEqual(antes);
  });

  it("RN-09: campo do motor não é aceito nem como pedido", async () => {
    const antes = await protocolo("RP-R03");
    const pedido = {
      protocolo: "RP-R03",
      campo: "status",
      valor: "ENCERRADO",
      versao: antes.versao,
    };
    expect(await editarCampoDaEquipe(conexao.db, CENTRAL, pedido, "x")).toMatchObject({
      ok: false,
      motivo: "pedido_invalido",
    });
    expect(await protocolo("RP-R03")).toEqual(antes);
  });

  it("RN-13: a gestão e o visitante não editam protocolo", async () => {
    const pedido: Pedido = { protocolo: "RP-R03", campo: "obsHub", valor: "x", versao: 1 };
    expect(await editar(GESTAO, pedido)).toMatchObject({ motivo: "persona_sem_edicao" });
    expect(await editar(undefined, pedido)).toMatchObject({ motivo: "sem_sessao" });
  });

  it("RN-12: estágio fora do catálogo da equipe, ou fora do acompanhamento, é recusado", async () => {
    const { versao } = await protocolo("RP-R03");
    expect(
      await editar(HUB_R03, {
        protocolo: "RP-R03",
        campo: "estagioHub",
        valor: "COBRANÇA AO HUB",
        versao,
      }),
    ).toMatchObject({ ok: false, motivo: "valor_fora_do_campo" });
    const arquivo = await protocolo("RP-R03-ARQ");
    expect(
      await editar(HUB_R03, {
        protocolo: "RP-R03-ARQ",
        campo: "estagioHub",
        valor: "EM ANÁLISE",
        versao: arquivo.versao,
      }),
    ).toMatchObject({ ok: false, motivo: "valor_fora_do_campo" });
    expect(await protocolo("RP-R03-ARQ")).toEqual(arquivo);
  });

  it("RN-09: analista só da equipe ativa, e do hub da própria região", async () => {
    const { versao } = await protocolo("RP-R03");
    const analista = (campo: "analistaHub" | "analistaCentral", valor: string, sessao: Sessao) =>
      editar(sessao, { protocolo: "RP-R03", campo, valor, versao });
    expect(await analista("analistaHub", "Hub Cinco", HUB_R03)).toMatchObject({
      motivo: "valor_fora_do_campo",
    });
    expect(await analista("analistaCentral", "Central Inativa", CENTRAL)).toMatchObject({
      motivo: "valor_fora_do_campo",
    });
    expect(await analista("analistaHub", "Hub Três", HUB_R03)).toMatchObject({ ok: true });
  });

  it("ADR-0004: observação de até 280 caracteres, sem caractere de controle; em branco limpa o campo", async () => {
    let { versao } = await protocolo("RP-R03");
    const obs = (valor: string | null) =>
      editar(HUB_R03, { protocolo: "RP-R03", campo: "obsHub", valor, versao });
    expect(await obs("a".repeat(281))).toMatchObject({ motivo: "pedido_invalido" });
    expect(await obs("linha\u0007")).toMatchObject({ motivo: "valor_fora_do_campo" });
    // Texto que parece HTML é só texto: vai como está e é exibido como texto.
    const comTag = await obs("<b>ok</b>");
    expect(comTag).toMatchObject({ ok: true });
    versao = (await protocolo("RP-R03")).versao;
    expect((await protocolo("RP-R03")).obsHub).toBe("<b>ok</b>");
    expect(await obs("   ")).toMatchObject({ ok: true });
    expect((await protocolo("RP-R03")).obsHub).toBeNull();
  });

  it("controle otimista: a edição sobre uma versão velha é recusada e não escreve", async () => {
    const { versao } = await protocolo("RP-R03");
    const pedido = (valor: string): Pedido => ({
      protocolo: "RP-R03",
      campo: "obsHub",
      valor,
      versao,
    });
    expect(await editar(HUB_R03, pedido("primeira"))).toMatchObject({ ok: true });
    expect(await editar(HUB_R03, pedido("segunda"))).toEqual({
      ok: false,
      motivo: "conflito_de_versao",
      mensagem: expect.stringMatching(/Confira o valor atual e refaça/),
      atual: { valor: "primeira", versao: versao + 1 },
    });
    expect((await protocolo("RP-R03")).obsHub).toBe("primeira");
    expect(await trilha()).toHaveLength(1);
  });

  it("ADR-0011: cada edição entra em audit.alteracoes, com antes, depois e quem fez", async () => {
    let { versao } = await protocolo("RP-R03");
    await editar(HUB_R03, {
      protocolo: "RP-R03",
      campo: "estagioHub",
      valor: "EM ANÁLISE",
      versao,
    });
    versao = (await protocolo("RP-R03")).versao;
    await editar(HUB_R03, {
      protocolo: "RP-R03",
      campo: "estagioHub",
      valor: ESTAGIO_DEVOLVIDO,
      versao,
    });
    const r05 = await protocolo("RP-R05");
    await editar(CENTRAL, {
      protocolo: "RP-R05",
      campo: "obsCentral",
      valor: "<b>ok</b>",
      versao: r05.versao,
    });
    const hub = "persona Analista do hub R03, IP com hash 3f2a9c1b0d4e";
    expect(await trilha()).toEqual([
      {
        usuario: hub,
        protocolo: "RP-R03",
        campo: "estagio_hub",
        antes: null,
        depois: "EM ANÁLISE",
      },
      {
        usuario: hub,
        protocolo: "RP-R03",
        campo: "estagio_hub",
        antes: "EM ANÁLISE",
        depois: ESTAGIO_DEVOLVIDO,
      },
      {
        usuario: "persona Analista da Central, IP com hash 3f2a9c1b0d4e",
        protocolo: "RP-R05",
        campo: "obs_central",
        antes: null,
        depois: "<b>ok</b>",
      },
    ]);
  });

  it("ADR-0011: edição recusada não deixa rastro na trilha", async () => {
    const { versao } = await protocolo("RP-R05");
    await editar(HUB_R03, { protocolo: "RP-R05", campo: "obsHub", valor: "x", versao });
    await editar(CENTRAL, { protocolo: "RP-R05", campo: "obsHub", valor: "x", versao });
    await editar(CENTRAL, {
      protocolo: "RP-R05",
      campo: "obsCentral",
      valor: "x",
      versao: versao + 9,
    });
    expect(await trilha()).toEqual([]);
  });

  it("RN-09: cada campo da equipe escreve na própria coluna, e só nela", () => {
    for (const campo of CAMPOS_EDITAVEIS) {
      expect(atribuicaoDoCampo(campo, "x")).toEqual({ [campo]: "x" });
    }
  });

  it("o autor leva a persona, a região do hub e só o começo do HMAC do IP", () => {
    expect(autorDaEdicao(HUB_R03, CHAVE_DO_IP)).toBe(
      "persona Analista do hub R03, IP com hash 3f2a9c1b0d4e",
    );
    expect(autorDaEdicao(CENTRAL, CHAVE_DO_IP)).not.toContain("000000");
  });
});
