import { describe, expect, it } from "vitest";
import {
  avaliarVolume,
  diasUteisEntre,
  PARAMETROS_ANOMALIA,
  type DiaDeVolume,
} from "./anomalias.ts";

/** Dias úteis seguidos a partir de segunda, 05/01/2026. */
function diasUteis(n: number, desde = "2026-01-05"): string[] {
  const dias: string[] = [];
  for (let t = Date.parse(`${desde}T00:00:00Z`); dias.length < n; t += 86_400_000) {
    const d = new Date(t);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) dias.push(d.toISOString().slice(0, 10));
  }
  return dias;
}

/** Histórico com os novos dados, um por dia útil; as outras métricas variam pouco em volta de 100. */
function historico(novos: readonly number[]): DiaDeVolume[] {
  return diasUteis(novos.length).map((dia, i) => ({
    dia,
    contagens: {
      novos: novos[i]!,
      estados_atualizados: 100 + (i % 5),
      estados_concluidos: 40 + (i % 3),
      estados_para_devolucao: 2 + (i % 2),
    },
  }));
}

const NORMAIS = [30, 28, 33, 31, 27, 35, 29, 32, 30, 26, 34, 31, 28, 30, 33, 29, 31, 27, 32, 30];

function seguinte(
  anteriores: readonly DiaDeVolume[],
  contagens: Record<string, number>,
  pular = 0,
) {
  const ultimo = anteriores.at(-1)!.dia;
  return { dia: diasUteis(2 + pular, ultimo).at(-1)!, contagens };
}

const normal = {
  novos: 30,
  estados_atualizados: 102,
  estados_concluidos: 41,
  estados_para_devolucao: 2,
};

describe("diasUteisEntre", () => {
  it("conta segunda a sexta depois do primeiro dia, até o segundo inclusive", () => {
    expect(diasUteisEntre("2026-01-05", "2026-01-06")).toBe(1); // segunda → terça
    expect(diasUteisEntre("2026-01-09", "2026-01-12")).toBe(1); // sexta → segunda
    expect(diasUteisEntre("2026-01-05", "2026-01-12")).toBe(5);
    expect(diasUteisEntre("2026-01-05", "2026-01-05")).toBe(0);
  });
});

describe("avaliarVolume (seção 4)", () => {
  it("um dia comum não é anomalia", () => {
    const anteriores = historico(NORMAIS);
    const r = avaliarVolume(anteriores, seguinte(anteriores, normal));
    expect(r.historico).toBe(PARAMETROS_ANOMALIA.janela);
    expect(r.anomala).toBe(false);
    expect(r.metricas.novos.mediana).toBe(30);
    expect(Math.abs(r.metricas.novos.score!)).toBeLessThan(1);
  });

  it("a faixa normal do gráfico de controle vai até o limite do score, dos dois lados", () => {
    const anteriores = historico(NORMAIS);
    const { novos } = avaliarVolume(anteriores, seguinte(anteriores, normal)).metricas;
    const escala = (novos.mad! / 0.6745) * PARAMETROS_ANOMALIA.limite;
    expect(novos.limiteInferior).toBeCloseTo(novos.mediana! - escala, 2);
    expect(novos.limiteSuperior).toBeCloseTo(novos.mediana! + escala, 2);
  });

  it("o triplo dos novos é anomalia, e só nos novos", () => {
    const anteriores = historico(NORMAIS);
    const r = avaliarVolume(anteriores, seguinte(anteriores, { ...normal, novos: 90 }));
    expect(r.anomala).toBe(true);
    expect(r.metricas.novos.anomalo).toBe(true);
    expect(r.metricas.novos.score!).toBeGreaterThan(PARAMETROS_ANOMALIA.limite);
    expect(r.metricas.atualizados.anomalo).toBe(false);
  });

  it("volume baixo demais também é anomalia", () => {
    const anteriores = historico(NORMAIS);
    const r = avaliarVolume(anteriores, seguinte(anteriores, { ...normal, novos: 0 }));
    expect(r.metricas.novos.anomalo).toBe(true);
    expect(r.metricas.novos.score!).toBeLessThan(-PARAMETROS_ANOMALIA.limite);
  });

  it("depois de um dia recusado, o movimento de dois dias úteis não é anomalia", () => {
    const anteriores = historico(NORMAIS);
    const dobro = {
      novos: 60,
      estados_atualizados: 204,
      estados_concluidos: 82,
      estados_para_devolucao: 4,
    };
    const r = avaliarVolume(anteriores, seguinte(anteriores, dobro, 1));
    expect(r.metricas.novos.porDiaUtil).toBe(30);
    expect(r.anomala).toBe(false);
  });

  it("um pico antigo na janela não esconde o seguinte: a mediana não se deixa levar", () => {
    const anteriores = historico([...NORMAIS.slice(0, 10), 95, ...NORMAIS.slice(11)]);
    const r = avaliarVolume(anteriores, seguinte(anteriores, { ...normal, novos: 90 }));
    expect(r.metricas.novos.anomalo).toBe(true);
  });

  it("usa só as últimas gravações da janela", () => {
    const anteriores = historico([...Array(10).fill(300), ...NORMAIS]);
    const r = avaliarVolume(anteriores, seguinte(anteriores, normal));
    expect(r.historico).toBe(PARAMETROS_ANOMALIA.janela);
    expect(r.metricas.novos.mediana).toBe(30);
    expect(r.anomala).toBe(false);
  });

  it("sem histórico suficiente não marca nada, por maior que seja o volume", () => {
    const anteriores = historico(NORMAIS.slice(0, PARAMETROS_ANOMALIA.historicoMinimo - 1));
    const r = avaliarVolume(anteriores, seguinte(anteriores, { ...normal, novos: 900 }));
    expect(r.historico).toBe(PARAMETROS_ANOMALIA.historicoMinimo - 1);
    expect(r.anomala).toBe(false);
    expect(r.metricas.novos).toMatchObject({ volume: 900, mediana: null, score: null });
  });

  it("sem MAD, usa o desvio absoluto médio; sem variação nenhuma, não há score", () => {
    const quaseIguais = historico([...Array(15).fill(2), 3, 2, 2, 2, 2]);
    const r = avaliarVolume(quaseIguais, seguinte(quaseIguais, { ...normal, novos: 9 }));
    expect(r.metricas.novos.mad).toBe(0);
    expect(r.metricas.novos.anomalo).toBe(true);

    const iguais = historico(Array(20).fill(0));
    const s = avaliarVolume(iguais, seguinte(iguais, { ...normal, novos: 1 }));
    expect(s.metricas.novos.score).toBeNull();
    expect(s.metricas.novos.anomalo).toBe(false);
  });

  it("recusa gravações fora de ordem", () => {
    const anteriores = historico(NORMAIS);
    expect(() => avaliarVolume(anteriores, { dia: anteriores[3]!.dia, contagens: normal })).toThrow(
      /ordem/,
    );
  });
});

describe("avaliarVolume depois de uma recusa pelo volume sem confirmação (#248)", () => {
  const anteriores = historico(NORMAIS);
  const ultimo = anteriores.at(-1)!.dia;
  const [diaDoPico, diaSeguinte, terceiro] = diasUteis(4, ultimo).slice(1);
  // O pico: três vezes os novos de sempre. Ninguém confirma, e o extrato seguinte o traz de novo.
  const pico = { ...normal, novos: 90 };
  // O motor passa só as contagens dos volumes que a recusa marcou: aqui, os novos.
  const recusa = { dia: diaDoPico!, contagens: { novos: 90 } };
  /** As contagens de `dias` dias úteis de movimento comum, sem a gravação no meio, com os novos dados. */
  const acumulado = (dias: number, novos: number) => ({
    novos,
    estados_atualizados: normal.estados_atualizados * dias,
    estados_concluidos: normal.estados_concluidos * dias,
    estados_para_devolucao: normal.estados_para_devolucao * dias,
  });

  it("seção 4: o pico é anomalia e o dia seguinte, com o pico ainda no extrato, também era", () => {
    expect(avaliarVolume(anteriores, { dia: diaDoPico!, contagens: pico }).anomala).toBe(true);
    // Sem o desconto: (90 + 30) / 2 dias úteis = 60 por dia, o dobro do normal.
    const semDesconto = avaliarVolume(anteriores, {
      dia: diaSeguinte!,
      contagens: acumulado(2, 120),
    });
    expect(semDesconto.metricas.novos.porDiaUtil).toBe(60);
    expect(semDesconto.anomala).toBe(true);
  });

  it("seção 4: o dia seguinte desconta o que a recusa já avaliou e não é recusado", () => {
    const r = avaliarVolume(
      anteriores,
      { dia: diaSeguinte!, contagens: acumulado(2, 120) },
      recusa,
    );
    expect(r.metricas.novos).toMatchObject({ volume: 120, jaAvaliado: 90, porDiaUtil: 30 });
    expect(r.anomala).toBe(false);
  });

  it("seção 4: um segundo pico depois da recusa continua sendo anomalia", () => {
    const r = avaliarVolume(
      anteriores,
      { dia: diaSeguinte!, contagens: acumulado(2, 90 + 90) },
      recusa,
    );
    expect(r.metricas.novos.porDiaUtil).toBe(90);
    expect(r.anomala).toBe(true);
  });

  it("seção 4: o movimento novo conta por dia útil desde a recusa", () => {
    const r = avaliarVolume(
      anteriores,
      { dia: terceiro!, contagens: acumulado(3, 90 + 60) },
      recusa,
    );
    expect(r.metricas.novos).toMatchObject({ jaAvaliado: 90, porDiaUtil: 30 });
    expect(r.anomala).toBe(false);
  });

  it("o que sumiu do extrato desde a recusa não deixa o volume negativo", () => {
    const r = avaliarVolume(anteriores, { dia: diaSeguinte!, contagens: acumulado(2, 40) }, recusa);
    expect(r.metricas.novos).toMatchObject({ jaAvaliado: 40, porDiaUtil: 0 });
  });

  it("seção 4: o volume que a recusa não marcou segue por dia útil desde a última gravação", () => {
    // Os estados atualizados de dois dias, sem a gravação no meio: 204 em 2 dias úteis, 102 por dia.
    const r = avaliarVolume(
      anteriores,
      { dia: diaSeguinte!, contagens: acumulado(2, 120) },
      recusa,
    );
    expect(r.metricas.atualizados).toMatchObject({ jaAvaliado: 0, porDiaUtil: 102 });
    expect(r.anomala).toBe(false);
  });

  it("sem recusa no meio, nada é descontado", () => {
    const r = avaliarVolume(anteriores, seguinte(anteriores, normal));
    expect(r.metricas.novos.jaAvaliado).toBe(0);
  });

  it("a recusa precisa ficar entre a última gravação e o dia", () => {
    expect(() => avaliarVolume(anteriores, { dia: diaDoPico!, contagens: normal }, recusa)).toThrow(
      /entre a última gravação/,
    );
    expect(() => avaliarVolume(anteriores, recusa, { dia: ultimo, contagens: pico })).toThrow(
      /entre a última gravação/,
    );
  });
});
