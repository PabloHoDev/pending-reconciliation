import { schema } from "@orvalia/db";
import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste, TIMEOUT_BANCO_MS } from "@orvalia/db/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  IP_DESCONHECIDO,
  LIMITES_PADRAO,
  SegredoDoLimiteInvalido,
  chaveDoIp,
  consumir,
  ipDaRequisicao,
  lerLimites,
} from "./limite.ts";

const SEGREDO = "segredo-do-limite-de-teste-com-32-caracteres+";
const IP_A = "203.0.113.7";
const IP_B = "198.51.100.23";
/** Início de uma janela de 10 minutos, para o teste não depender da hora em que roda. */
const AGORA = Date.UTC(2026, 0, 5, 12, 0, 0);
const DEZ_MINUTOS = 10 * 60_000;

let conexao: ConexaoPGlite;

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
}, TIMEOUT_BANCO_MS);

afterAll(() => conexao?.fechar());

beforeEach(async () => {
  await conexao.db.delete(schema.limites);
});

const simular = (ip: string, agora = AGORA) =>
  consumir(conexao.db, "simulacao", chaveDoIp(ip, SEGREDO), LIMITES_PADRAO.simulacao, agora);

describe("limite de taxa por IP (ADR-0004, item 1)", () => {
  it("cinco simulações em 10 minutos passam; a sexta é recusada", async () => {
    for (let i = 1; i <= 5; i++) {
      expect(await simular(IP_A, AGORA + i * 1000)).toEqual({ permitido: true, restantes: 5 - i });
    }
    expect(await simular(IP_A, AGORA + 6000)).toEqual({ permitido: false, tenteEmSegundos: 594 });
  });

  it("o pedido recusado também conta: insistir não abre espaço", async () => {
    for (let i = 0; i < 8; i++) await simular(IP_A);
    const [linha] = await conexao.db.select().from(schema.limites);
    expect(linha?.contagem).toBe(8);
    expect(await simular(IP_A)).toMatchObject({ permitido: false });
  });

  it("cada IP e cada ação têm a própria conta", async () => {
    for (let i = 0; i < 5; i++) await simular(IP_A);
    expect(await simular(IP_B)).toMatchObject({ permitido: true });
    const edicao = await consumir(
      conexao.db,
      "edicao",
      chaveDoIp(IP_A, SEGREDO),
      LIMITES_PADRAO.edicao,
      AGORA,
    );
    expect(edicao).toEqual({ permitido: true, restantes: 29 });
  });

  it("a janela seguinte começa do zero", async () => {
    for (let i = 0; i < 6; i++) await simular(IP_A);
    expect(await simular(IP_A, AGORA + DEZ_MINUTOS)).toEqual({ permitido: true, restantes: 4 });
  });

  describe("o IP bruto não aparece no banco nem no log", () => {
    const espioes: ReturnType<typeof vi.spyOn>[] = [];
    beforeEach(() => {
      for (const metodo of ["log", "info", "warn", "error", "debug"] as const) {
        espioes.push(vi.spyOn(console, metodo).mockImplementation(() => undefined));
      }
    });
    afterEach(() => {
      for (const e of espioes.splice(0)) e.mockRestore();
    });

    it("no banco fica só o HMAC, e nada que o console recebeu tem o IP", async () => {
      for (let i = 0; i < 7; i++) await simular(IP_A);
      await simular(IP_B);
      const { rows } = await conexao.client.query("select * from demo.limites");
      const banco = JSON.stringify(rows);
      expect(banco).not.toContain(IP_A);
      expect(banco).not.toContain(IP_B);
      expect(rows.map((r) => (r as { chave: string }).chave)).toEqual(
        expect.arrayContaining([chaveDoIp(IP_A, SEGREDO), chaveDoIp(IP_B, SEGREDO)]),
      );
      const logado = JSON.stringify(espioes.map((e) => e.mock.calls));
      expect(logado).not.toContain(IP_A);
      expect(logado).not.toContain(IP_B);
    });

    it("o banco recusa uma chave que não seja HMAC, mesmo vinda do papel da aplicação", async () => {
      await expect(
        conexao.client.transaction(async (tx) => {
          await tx.query("set local role orv_web");
          await tx.query(
            "insert into demo.limites (acao, chave, janela_inicio) values ('edicao', $1, now())",
            [IP_A],
          );
        }),
      ).rejects.toThrow(/limites_chave_e_hmac/);
      expect((await conexao.client.query("select * from demo.limites")).rows).toEqual([]);
    });
  });

  it("a chave muda com o segredo, e sem segredo (ou curto) não há chave", () => {
    expect(chaveDoIp(IP_A, SEGREDO)).toMatch(/^[0-9a-f]{64}$/);
    expect(chaveDoIp(IP_A, SEGREDO)).not.toBe(chaveDoIp(IP_A, `${SEGREDO}x`));
    expect(() => chaveDoIp(IP_A, undefined)).toThrow(SegredoDoLimiteInvalido);
    expect(() => chaveDoIp(IP_A, "curto")).toThrow(SegredoDoLimiteInvalido);
  });
});

describe("de onde vem o IP", () => {
  const cabecalhos = (valores: Record<string, string>) => new Headers(valores);

  it("só do cabeçalho da plataforma, primeiro da lista", () => {
    expect(ipDaRequisicao(cabecalhos({ "x-vercel-forwarded-for": `${IP_A}, 10.0.0.1` }))).toBe(
      IP_A,
    );
  });

  it("um X-Forwarded-For escrito pelo cliente não é lido", () => {
    expect(ipDaRequisicao(cabecalhos({ "x-forwarded-for": IP_B }))).toBe(IP_DESCONHECIDO);
  });

  it("o cabeçalho pode ser trocado por configuração", () => {
    expect(ipDaRequisicao(cabecalhos({ "x-real-ip": IP_B }), "x-real-ip")).toBe(IP_B);
  });
});

describe("limites por variável de ambiente", () => {
  it("sem variável, os limites do ADR-0004", () => {
    expect(lerLimites({})).toEqual({ limites: LIMITES_PADRAO, invalidas: [] });
  });

  it("máximo/minutos ajusta a ação", () => {
    expect(lerLimites({ ORV_LIMITE_SIMULACAO: "2/1" }).limites.simulacao).toEqual({
      maximo: 2,
      janelaMs: 60_000,
    });
  });

  it("valor fora do formato não afrouxa: fica o padrão, e a variável é apontada", () => {
    const { limites, invalidas } = lerLimites({
      ORV_LIMITE_SIMULACAO: "muitas",
      ORV_LIMITE_EDICAO: "0/10",
      ORV_LIMITE_DOWNLOAD: "20/0",
    });
    expect(limites).toEqual(LIMITES_PADRAO);
    expect(invalidas).toEqual(["ORV_LIMITE_SIMULACAO", "ORV_LIMITE_EDICAO", "ORV_LIMITE_DOWNLOAD"]);
  });
});
