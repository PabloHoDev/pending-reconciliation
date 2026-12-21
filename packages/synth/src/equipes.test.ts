import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste, TIMEOUT_BANCO_MS } from "@orvalia/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  decidirEdicoes,
  destinoDaEquipe,
  DEVOLVIDO,
  editarCrp,
  PARAMETROS_EQUIPES,
  type ProtocoloDaEquipe,
  USUARIO_DAS_EQUIPES,
} from "./equipes.ts";
import { implantarCrp } from "./implantacao.ts";
import { simulacaoDeReferencia } from "./testing.ts";

const protocolo = (n: number, extra: Partial<ProtocoloDaEquipe> = {}): ProtocoloDaEquipe => ({
  protocolo: `RP-2026-${String(n).padStart(7, "0")}`,
  dataInicio: "2026-01-02",
  estagioHub: null,
  estagioCentral: null,
  versao: 1,
  ...extra,
});

/** O primeiro protocolo, a partir de `de`, com o destino pedido na semente 42. */
function comDestino(destino: string, de = 0): ProtocoloDaEquipe {
  for (let n = de; ; n++) {
    const p = protocolo(n);
    if (destinoDaEquipe(42, p.protocolo).destino === destino) return p;
  }
}

describe("destinoDaEquipe", () => {
  it("é reprodutível: depende só da semente e do protocolo", () => {
    expect(destinoDaEquipe(42, "RP-2026-0000123")).toEqual(destinoDaEquipe(42, "RP-2026-0000123"));
  });

  it("RN-07: ~1 % devolvido nos dois estágios e ~1 % num só (seção 6)", () => {
    const n = 40_000;
    const contagem = { nos_dois: 0, so_hub: 0, so_central: 0, nenhum: 0 };
    for (let i = 0; i < n; i++) contagem[destinoDaEquipe(42, protocolo(i).protocolo).destino]++;
    expect(contagem.nos_dois / n).toBeCloseTo(PARAMETROS_EQUIPES.devolvidoNosDois, 2);
    expect((contagem.so_hub + contagem.so_central) / n).toBeCloseTo(
      PARAMETROS_EQUIPES.devolvidoNumSo,
      2,
    );
    expect(contagem.so_hub).toBeGreaterThan(0);
    expect(contagem.so_central).toBeGreaterThan(0);
  });
});

describe("decidirEdicoes", () => {
  it("RN-07: marca DEVOLVIDO nos dois estágios só depois dos dias sorteados", () => {
    const p = comDestino("nos_dois");
    const { diasAteAMarca } = destinoDaEquipe(42, p.protocolo);
    const dia = (d: number) => new Date(Date.UTC(2026, 0, 2 + d)).toISOString().slice(0, 10);
    const antes = decidirEdicoes([p], dia(diasAteAMarca - 1), 42);
    expect(antes.gabarito.paraDevolucao).toEqual([]);
    const depois = decidirEdicoes([p], dia(diasAteAMarca), 42);
    expect(depois.edicoes[0]?.campos).toMatchObject({
      estagioHub: DEVOLVIDO,
      estagioCentral: DEVOLVIDO,
    });
    expect(depois.gabarito.paraDevolucao).toEqual([p.protocolo]);
  });

  it("RN-07: DEVOLVIDO num estágio só entra na contagem parcial", () => {
    const hub = comDestino("so_hub");
    const central = comDestino("so_central");
    const { gabarito } = decidirEdicoes([hub, central], "2026-03-01", 42);
    expect(gabarito.devolucaoParcial).toEqual([hub.protocolo, central.protocolo]);
    expect(gabarito.paraDevolucao).toEqual([]);
  });

  it("a anotação do dia a dia nunca escreve DEVOLVIDO nem apaga a marca", () => {
    const protocolos = Array.from({ length: 5000 }, (_, i) =>
      protocolo(i, i % 2 === 0 ? { estagioHub: DEVOLVIDO } : {}),
    );
    const { edicoes } = decidirEdicoes(protocolos, "2026-01-03", 42);
    const comuns = edicoes.filter((e) => destinoDaEquipe(42, e.protocolo).destino === "nenhum");
    expect(comuns.length).toBeGreaterThan(0);
    for (const e of comuns) {
      expect(Object.values(e.campos)).not.toContain(DEVOLVIDO);
      const atual = protocolos.find((p) => p.protocolo === e.protocolo)!;
      if (atual.estagioHub === DEVOLVIDO) expect(e.campos.estagioHub).toBeUndefined();
    }
  });

  it("o gabarito descreve o estado depois das edições, e repetir o dia não marca de novo", () => {
    const protocolos = [comDestino("nos_dois"), comDestino("so_hub"), protocolo(999_999)];
    const primeira = decidirEdicoes(protocolos, "2026-03-01", 42);
    const editados = protocolos.map((p) => ({
      ...p,
      ...primeira.edicoes.find((e) => e.protocolo === p.protocolo)?.campos,
    }));
    const segunda = decidirEdicoes(editados, "2026-03-01", 42);
    expect(segunda.gabarito.paraDevolucao).toEqual(primeira.gabarito.paraDevolucao);
    expect(segunda.gabarito.devolucaoParcial).toEqual(primeira.gabarito.devolucaoParcial);
    expect(segunda.edicoes.filter((e) => Object.values(e.campos).includes(DEVOLVIDO))).toEqual([]);
  });
});

describe("editarCrp na CRP implantada (semente 42)", () => {
  let conexao: ConexaoPGlite;

  beforeAll(async () => {
    conexao = await criarBancoDeTeste();
    await implantarCrp(conexao.db, (await simulacaoDeReferencia(0)).legado);
  }, TIMEOUT_BANCO_MS * 4);

  afterAll(() => conexao?.fechar());

  it(
    "RN-09 e RN-07: grava como orv_web só os campos das equipes, e o banco fica como o gabarito diz",
    async () => {
      const consultar = async <T>(sql: string) => (await conexao.client.query<T>(sql)).rows;
      const antes = await consultar<{ protocolo: string; area: string; destino: string }>(
        "select protocolo, area::text, destino::text from crp.protocolos order by protocolo",
      );
      const gabarito = await editarCrp(conexao.db, "2026-01-05", 42);
      expect(gabarito.paraDevolucao.length).toBeGreaterThan(0);
      expect(gabarito.devolucaoParcial.length).toBeGreaterThan(0);
      expect(gabarito.editados).toBeGreaterThan(gabarito.paraDevolucao.length);

      const nosDois = await consultar<{ protocolo: string }>(
        `select protocolo from crp.protocolos where destino = 'acompanhamento'
         and estagio_hub = '${DEVOLVIDO}' and estagio_central = '${DEVOLVIDO}' order by protocolo`,
      );
      expect(nosDois.map((p) => p.protocolo)).toEqual(gabarito.paraDevolucao);
      expect(
        await consultar(
          "select protocolo, area::text, destino::text from crp.protocolos order by protocolo",
        ),
      ).toEqual(antes);
      // ADR-0011: cada campo editado entra na trilha, com as equipes simuladas como autoras.
      const trilha = await consultar<{ usuario: string; protocolos: number }>(
        `select usuario, count(distinct protocolo)::int as protocolos from audit.alteracoes
         where origem = 'usuario' group by usuario`,
      );
      expect(trilha).toEqual([{ usuario: USUARIO_DAS_EQUIPES, protocolos: gabarito.editados }]);
      const [usuario] = await consultar<{ u: string }>("select current_user as u");
      expect(usuario?.u).not.toBe("orv_web");
    },
    TIMEOUT_BANCO_MS * 4,
  );
});
