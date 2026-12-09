import { AREAS, STATUS } from "@orvalia/db";
import { describe, expect, it } from "vitest";
import {
  ehConcluido,
  ESTADO_FINAL,
  ESTADOS_DE_REABERTURA,
  ESTADOS_INICIAIS,
  TRANSICOES,
  type Estado,
} from "./ciclo.ts";

const TODOS = AREAS.flatMap((area) => STATUS.map((status): Estado => `${area}/${status}`));

describe("cadeia de Markov", () => {
  it("tem uma linha para cada combinação de área e status", () => {
    expect(Object.keys(TRANSICOES).sort()).toEqual([...TODOS].sort());
  });

  it("cada linha é uma distribuição: chances positivas, soma menor que 1, sem ir para si mesma", () => {
    for (const [origem, saidas] of Object.entries(TRANSICOES)) {
      const soma = saidas.reduce((s, [, p]) => s + p, 0);
      expect(soma, origem).toBeLessThan(1);
      for (const [destino, p] of saidas) {
        expect(p, `${origem} → ${destino}`).toBeGreaterThan(0);
        expect(destino).not.toBe(origem);
      }
    }
  });

  it("todo estado alcançável chega ao fim do ciclo, que é o único sem saída", () => {
    const alcancaveis = new Set<Estado>(ESTADOS_INICIAIS.map(([e]) => e));
    for (const e of alcancaveis) for (const [d] of TRANSICOES[e]) alcancaveis.add(d);
    for (const e of alcancaveis) {
      const vistos = new Set<Estado>([e]);
      for (const v of vistos) for (const [d] of TRANSICOES[v]) vistos.add(d);
      expect(vistos.has(ESTADO_FINAL), e).toBe(true);
      if (e !== ESTADO_FINAL) expect(TRANSICOES[e].length, e).toBeGreaterThan(0);
    }
    expect(TRANSICOES[ESTADO_FINAL]).toEqual([]);
  });

  it("RN-01: repasse novo nasce aberto; quase todos numa área que a CRP acompanha", () => {
    for (const [estado] of ESTADOS_INICIAIS) expect(estado).toMatch(/\/ABERTO$/);
    expect(ESTADOS_INICIAIS.reduce((s, [, p]) => s + p, 0)).toBeCloseTo(1);
  });

  it("RN-05: reabrir leva a um estado em aberto", () => {
    for (const [estado] of ESTADOS_DE_REABERTURA) expect(ehConcluido(estado)).toBe(false);
  });
});

describe("RN-04: concluído no gerador", () => {
  it.each([
    ["AUDITORIA/ENCERRADO", false],
    ["TRIAGEM_FINANCEIRA/ABERTO", false],
    ["TRIAGEM_FINANCEIRA/ENCERRADO", false],
    ["CONFERENCIA_PAGAMENTOS/ABERTO", true],
    ["CONTAS_A_PAGAR/CONTESTADO", true],
    ["CONFERENCIA_FISCAL/ENCERRADO", true],
    ["CONFERENCIA_FISCAL/RECUSADO", false],
    ["RELACIONAMENTO_PARCEIRO/ENCERRADO", true],
    ["APOIO_RELACIONAMENTO/CONTESTADO", true],
    ["RELACIONAMENTO_PARCEIRO/ABERTO", false],
    ["APOIO_RELACIONAMENTO/RECUSADO", false],
  ] as const)("RN-04: %s → concluído = %s", (estado, esperado) => {
    expect(ehConcluido(estado)).toBe(esperado);
  });
});
