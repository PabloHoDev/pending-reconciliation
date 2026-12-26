import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { gerarMundo, PARAMETROS_MUNDO, REGIOES } from "./mundo.ts";
import { chaveDeNome, distanciaDeEdicao } from "./nomes.ts";

const mundo = gerarMundo(42);
const hashDe = (valor: unknown) => createHash("sha256").update(JSON.stringify(valor)).digest("hex");

describe("reprodutibilidade", () => {
  it("a mesma semente gera o mesmo mundo", () => {
    expect(hashDe(gerarMundo(42))).toBe(hashDe(mundo));
  });

  it("outra semente gera outro mundo", () => {
    expect(hashDe(gerarMundo(43))).not.toBe(hashDe(mundo));
  });

  it("o mundo da semente 42 não muda sem querer", () => {
    // Mudou o gerador de propósito? Confira o novo mundo e atualize este hash no mesmo commit.
    expect(hashDe(mundo)).toBe("750f15a6a0a00d1a90e79e8e4bf7414682aef3e21103c50bc989a412b35cb0dd");
  });
});

describe("regiões e filiais", () => {
  it("tem as 13 regiões fixas, cada uma com a cidade do hub numa filial dela", () => {
    expect(mundo.regioes.map((r) => [r.codigo, r.nome])).toEqual(REGIOES.map((r) => [...r]));
    for (const r of mundo.regioes) {
      expect(mundo.filiais).toContainEqual(
        expect.objectContaining({ regiao: r.codigo, cidade: r.cidadeHub }),
      );
    }
  });

  it("RN-01: exatamente uma região tem uma filial só; as outras têm de 2 a 5", () => {
    const porRegiao = Map.groupBy(mundo.filiais, (f) => f.regiao);
    const tamanhos = mundo.regioes.map((r) => porRegiao.get(r.codigo)?.length ?? 0);
    expect(tamanhos.filter((n) => n === 1)).toHaveLength(1);
    const { min, max } = PARAMETROS_MUNDO.filiaisPorRegiao;
    for (const n of tamanhos.filter((t) => t !== 1)) {
      expect(n).toBeGreaterThanOrEqual(min);
      expect(n).toBeLessThanOrEqual(max);
    }
  });

  it("filiais têm código F001… em sequência e cidades distintas", () => {
    expect(mundo.filiais.map((f) => f.codigo)).toEqual(
      mundo.filiais.map((_, i) => `F${String(i + 1).padStart(3, "0")}`),
    );
    const chaves = mundo.filiais.map((f) => chaveDeNome(f.cidade));
    expect(new Set(chaves).size).toBe(chaves.length);
  });
});

describe("equipe", () => {
  it("tem um analista de hub por região e 4 da Central, todos com nomes distintos", () => {
    const hub = mundo.equipe.filter((m) => m.equipe === "hub");
    const central = mundo.equipe.filter((m) => m.equipe === "central");
    expect(hub.map((m) => m.regiao)).toEqual(REGIOES.map(([codigo]) => codigo));
    expect(central).toHaveLength(PARAMETROS_MUNDO.analistasCentral);
    expect(central.every((m) => m.regiao === null)).toBe(true);
    expect(new Set(mundo.equipe.map((m) => m.nome)).size).toBe(mundo.equipe.length);
  });
});

describe("parceiros", () => {
  const todos = [...mundo.carteira, ...mundo.fora];

  it("tem ~20 na carteira e ~2 mil fora, com códigos do ERP únicos e sequenciais", () => {
    expect(mundo.carteira).toHaveLength(PARAMETROS_MUNDO.parceirosCarteira);
    expect(mundo.fora).toHaveLength(PARAMETROS_MUNDO.parceirosFora);
    expect(todos.map((p) => p.codigo).sort()).toEqual(
      todos.map((_, i) => `P${String(i + 1).padStart(5, "0")}`),
    );
  });

  it("RN-01: nenhum nome repete, mesmo ignorando acento, caixa, pontuação e espaços", () => {
    const chaves = todos.map((p) => chaveDeNome(p.nome));
    expect(new Set(chaves).size).toBe(chaves.length);
  });

  it("a carteira cobre todas as regiões, com o hub e a Central certos", () => {
    expect(new Set(mundo.carteira.map((p) => p.regiao)).size).toBe(REGIOES.length);
    for (const p of mundo.carteira) {
      const regiao = mundo.regioes.find((r) => r.codigo === p.regiao)!;
      expect(p.cidadeHub).toBe(regiao.cidadeHub);
      expect(mundo.equipe).toContainEqual({ nome: p.analistaHub, equipe: "hub", regiao: p.regiao });
      expect(mundo.equipe).toContainEqual({
        nome: p.analistaCentral,
        equipe: "central",
        regiao: null,
      });
    }
  });

  it("RN-11: um parecido conhecido e vários desconhecidos, cada um de um parceiro diferente da carteira (#180)", () => {
    const parecidos = mundo.fora.filter((p) => p.parecidoCom !== null);
    expect(parecidos).toHaveLength(1 + PARAMETROS_MUNDO.parecidosDesconhecidos);
    expect(PARAMETROS_MUNDO.parecidosDesconhecidos).toBeGreaterThan(1);
    expect(parecidos.filter((p) => p.conhecidoPelaCrp)).toHaveLength(1);
    expect(mundo.fora.filter((p) => p.conhecidoPelaCrp)).toHaveLength(1);

    const alvos = new Set(parecidos.map((p) => p.parecidoCom));
    expect(alvos.size).toBe(parecidos.length);
    for (const p of parecidos) {
      const original = mundo.carteira.find((c) => c.codigo === p.parecidoCom)!;
      expect(distanciaDeEdicao(chaveDeNome(p.nome), chaveDeNome(original.nome))).toBe(1);
    }
  });

  it("RN-11: nenhum outro parceiro de fora fica a uma edição da carteira, em nenhuma semente", () => {
    for (const semente of [42, 7]) {
      const m = gerarMundo(semente);
      const chaves = m.carteira.map((c) => chaveDeNome(c.nome));
      const pertoDaCarteira = m.fora.filter((f) => {
        const chave = chaveDeNome(f.nome);
        return chaves.some(
          (c) => Math.abs(c.length - chave.length) <= 1 && distanciaDeEdicao(chave, c) <= 1,
        );
      });
      expect(pertoDaCarteira.map((f) => f.codigo).sort()).toEqual(
        m.fora
          .filter((f) => f.parecidoCom !== null)
          .map((f) => f.codigo)
          .sort(),
      );
    }
  }, 60_000);
});
