import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { ehDiaUtil } from "./calendario.ts";
import { ehConcluido, ESTADO_FINAL, ESTADOS_INICIAIS, type Estado } from "./ciclo.ts";
import { anomaliaDoDia, PARAMETROS_DEFEITOS } from "./defeitos.ts";
import { avancarDia, fatorDoDia, iniciarErp, type Erp, type EventosDoDia } from "./erp.ts";
import { gerarMundo } from "./mundo.ts";
import { chaveDeNome } from "./nomes.ts";

/** Montar o ERP aquecido leva alguns segundos; a suíte faz isso uma vez e anda 60 dias úteis. */
const TIMEOUT_MS = 60_000;
const DIAS = 60;

const mundo = gerarMundo(42);
const carteira = new Set(mundo.carteira.map((p) => p.codigo));
const nomeOficial = new Map([...mundo.carteira, ...mundo.fora].map((p) => [p.codigo, p.nome]));
const estadoDe = (r: { area: string; status: string }) => `${r.area}/${r.status}` as Estado;

let erp: Erp;
let inicial: { tamanho: number; carteiraAntigaAberta: number };
const dias: (EventosDoDia & { tamanho: number; novosCarteira: number })[] = [];

const hashDe = (e: Erp) =>
  createHash("sha256")
    .update(JSON.stringify({ dia: e.dia, repasses: [...e.repasses.values()] }))
    .digest("hex");

beforeAll(() => {
  erp = iniciarErp(mundo, "2026-01-05");
  const repasses = [...erp.repasses.values()];
  inicial = {
    tamanho: repasses.length,
    carteiraAntigaAberta: repasses.filter(
      (r) => carteira.has(r.parceiro) && r.dataDeposito < "2026-01-01" && !ehConcluido(estadoDe(r)),
    ).length,
  };
  for (let i = 0; i < DIAS; i++) {
    const eventos = avancarDia(erp);
    const novosCarteira = eventos.novos.filter((p) => carteira.has(erp.repasses.get(p)!.parceiro));
    dias.push({ ...eventos, tamanho: erp.repasses.size, novosCarteira: novosCarteira.length });
  }
}, TIMEOUT_MS);

describe("reprodutibilidade", () => {
  it(
    "a mesma semente gera o mesmo ERP, dia após dia",
    () => {
      const outro = iniciarErp(mundo, "2026-01-05");
      for (let i = 0; i < DIAS; i++) avancarDia(outro);
      expect(hashDe(outro)).toBe(hashDe(erp));
    },
    TIMEOUT_MS,
  );

  it("o ERP da semente 42 não muda sem querer", () => {
    // Mudou o gerador de propósito? Confira o novo ERP e atualize este hash no mesmo commit.
    expect(hashDe(erp)).toBe("a2e346eb987a29d266c05817fe33ba20748a90e9bd5b53f52c78b8b75b902535");
  });

  it("começa no dia útil anterior ao pedido e anda só em dias úteis", () => {
    expect(dias[0]!.dia).toBe("2026-01-05");
    expect(dias.every((d) => ehDiaUtil(d.dia))).toBe(true);
    expect(erp.dia).toBe(dias.at(-1)!.dia);
  });

  it("recusa começar num fim de semana", () => {
    expect(() => iniciarErp(mundo, "2026-01-10")).toThrow(/útil/);
  });
});

describe("volume (seção 6)", () => {
  it("o extrato fica perto de 40 mil linhas todo dia", () => {
    expect(inicial.tamanho).toBeGreaterThan(36_000);
    for (const d of dias) {
      expect(d.tamanho, d.dia).toBeGreaterThan(36_000);
      expect(d.tamanho, d.dia).toBeLessThan(46_000);
    }
  });

  it("poucas dezenas de repasses novos da carteira por dia", () => {
    const media = dias.reduce((s, d) => s + d.novosCarteira, 0) / dias.length;
    expect(media).toBeGreaterThan(20);
    expect(media).toBeLessThan(45);
  });

  it("segunda-feira e fim de mês têm mais movimento", () => {
    expect(fatorDoDia("2026-01-07")).toBe(1); // quarta comum
    expect(fatorDoDia("2026-01-12")).toBe(1.3); // segunda
    expect(fatorDoDia("2026-01-28")).toBe(1.25); // antepenúltimo dia útil de janeiro
    expect(fatorDoDia("2026-03-30")).toBeCloseTo(1.3 * 1.25); // segunda no fim de março
    const mediaNovos = (filtro: (f: number) => boolean) => {
      const sel = dias.filter((d) => filtro(fatorDoDia(d.dia)) && !anomaliaDoDia(42, d.dia));
      return sel.reduce((s, d) => s + d.novos.length, 0) / sel.length;
    };
    expect(mediaNovos((f) => f > 1)).toBeGreaterThan(mediaNovos((f) => f === 1));
  });
  it("no pico de novos do mês, o ERP recebe o triplo dos novos de um dia comum", () => {
    const comuns = dias.filter((d) => !anomaliaDoDia(42, d.dia));
    // Novos por unidade de sazonalidade, para comparar o pico com os dias comuns sem a segunda e o fim de mês.
    const porFator = (d: EventosDoDia) => d.novos.length / fatorDoDia(d.dia);
    const comum = comuns.reduce((s, d) => s + porFator(d), 0) / comuns.length;
    const picos = dias.filter((d) => anomaliaDoDia(42, d.dia) === "pico_de_novos");
    expect(picos).toHaveLength(2); // janeiro e fevereiro; o de março cai depois dos 60 dias
    for (const d of picos) {
      expect(porFator(d) / comum, d.dia).toBeCloseTo(PARAMETROS_DEFEITOS.fatorPicoDeNovos, 0);
    }
  });
});

describe("repasses", () => {
  it("protocolo único, no formato do ERP, com o ano da entrada", () => {
    for (const r of erp.repasses.values()) {
      expect(r.protocolo).toMatch(/^RP-\d{4}-\d{7}$/);
      expect(r.protocolo.slice(3, 7)).toBe(r.dataEntrada.slice(0, 4));
    }
  });

  it("o depósito vem antes da entrada, e a entrada é num dia útil", () => {
    for (const r of erp.repasses.values()) {
      expect(r.dataDeposito <= r.dataEntrada, r.protocolo).toBe(true);
      expect(ehDiaUtil(r.dataEntrada), r.protocolo).toBe(true);
    }
  });

  it("valor log-normal: mediana perto de R$ 800 e cauda longa", () => {
    const valores = [...erp.repasses.values()].map((r) => r.valorCentavos).sort((a, b) => a - b);
    const mediana = valores[valores.length >> 1]! / 100;
    const p99 = valores[Math.floor(valores.length * 0.99)]! / 100;
    expect(mediana).toBeGreaterThan(700);
    expect(mediana).toBeLessThan(900);
    expect(p99).toBeGreaterThan(4 * mediana);
    expect(valores[0]).toBeGreaterThanOrEqual(100);
  });

  it("RN-01: repasse novo nasce num dos estados iniciais, aberto", () => {
    const iniciais = new Set(ESTADOS_INICIAIS.map(([e]) => e));
    for (const d of dias.slice(-5)) {
      for (const p of d.novos) {
        const r = erp.repasses.get(p)!;
        if (r.dataEntrada === erp.dia) expect(iniciais.has(estadoDe(r)), p).toBe(true);
      }
    }
  });

  it("RN-11: ~5 % dos nomes vêm digitados de outro jeito, sempre com a chave do nome oficial", () => {
    const repasses = [...erp.repasses.values()];
    const diferentes = repasses.filter((r) => r.nomeDigitado !== nomeOficial.get(r.parceiro));
    expect(diferentes.length / repasses.length).toBeGreaterThan(0.03);
    expect(diferentes.length / repasses.length).toBeLessThan(0.07);
    for (const r of diferentes) {
      expect(chaveDeNome(r.nomeDigitado)).toBe(chaveDeNome(nomeOficial.get(r.parceiro)!));
    }
  });

  it("RN-02: a carteira começa com backlog em aberto de depósitos de 2024-2025", () => {
    expect(inicial.carteiraAntigaAberta).toBeGreaterThan(100);
  });
});

describe("ciclo de vida", () => {
  it("RN-05: cerca de 3 % dos concluídos reabrem", () => {
    const concluidos = dias.reduce((s, d) => s + d.concluidos.length, 0);
    const reabertos = dias.reduce((s, d) => s + d.reabertos.length, 0);
    expect(reabertos / concluidos).toBeGreaterThan(0.02);
    expect(reabertos / concluidos).toBeLessThan(0.04);
  });

  it("os eventos batem com o estado: concluídos estão concluídos, reabertos estão em aberto", () => {
    const ultimo = dias.at(-1)!;
    for (const p of ultimo.concluidos) {
      const r = erp.repasses.get(p);
      if (r) expect(ehConcluido(estadoDe(r)), p).toBe(true);
    }
    for (const p of ultimo.reabertos)
      expect(ehConcluido(estadoDe(erp.repasses.get(p)!)), p).toBe(false);
  });

  it("só sai do extrato quem chegou ao fim do ciclo", () => {
    expect(dias.some((d) => d.saidas.length > 0)).toBe(true);
    for (const d of dias) for (const p of d.saidas) expect(erp.repasses.has(p)).toBe(false);
    const noFim = [...erp.repasses.values()].filter((r) => estadoDe(r) === ESTADO_FINAL);
    expect(noFim.length).toBeGreaterThan(0);
  });

  it("todas as áreas e todos os status aparecem no extrato", () => {
    const repasses = [...erp.repasses.values()];
    expect(new Set(repasses.map((r) => r.area)).size).toBe(7);
    expect(new Set(repasses.map((r) => r.status)).size).toBe(4);
  });
});
