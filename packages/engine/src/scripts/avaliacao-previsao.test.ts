import { describe, expect, it } from "vitest";
import { PARAMETROS_PREVISAO } from "../previsao.ts";
import { avaliarPrevisao, modelosDaComparacao, seriesDoGerador } from "./avaliacao-previsao.ts";

const TIMEOUT_MS = 120_000;
const mesmo = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

describe("avaliação da previsão de backlog contra o gerador (#122, ADR-0010)", () => {
  it(
    "a série do gerador tem um ponto por dia gravado, e o total é a soma das regiões",
    () => {
      const s = seriesDoGerador(1, 30);
      // Um defeito do dia por mês (dois em 30 dias úteis de janeiro e fevereiro) não grava.
      expect(s.total.length).toBeGreaterThanOrEqual(26);
      expect(s.total.length).toBeLessThan(30);
      s.total.forEach((total, i) => {
        const soma = [...s.porRegiao.values()].reduce((acc, serie) => acc + serie[i]!, 0);
        expect(total).toBe(soma);
      });
      expect(Math.min(...s.total)).toBeGreaterThan(1000);
    },
    TIMEOUT_MS,
  );

  it(
    "o modelo do motor está na comparação e não perde para nenhum outro por mais de 3 % no erro médio",
    () => {
      expect(modelosDaComparacao().some((m) => mesmo(m, PARAMETROS_PREVISAO.modelo))).toBe(true);
      const r = avaliarPrevisao([1, 2], 50);
      const media = (mae: (number | null)[]) =>
        [1, 5, 10].reduce((s, h) => s + (mae[h - 1] ?? 0), 0) / 3;
      const doMotor = r.resultados.find((x) => mesmo(x.modelo, PARAMETROS_PREVISAO.modelo))!;
      const melhor = Math.min(...r.resultados.map((x) => media(x.total.mae)));
      expect(media(doMotor.total.mae)).toBeLessThanOrEqual(melhor * 1.03);
    },
    TIMEOUT_MS,
  );
});
