import { describe, expect, it } from "vitest";
import {
  medirErro,
  preverBacklog,
  preverBacklogDoDia,
  previsoesPorOrigem,
  proximosDiasUteis,
  somarErros,
  TOTAL,
  type Modelo,
} from "./previsao.ts";

const INGENUO: Modelo = { tipo: "ingenuo" };

describe("previsoesPorOrigem", () => {
  it("o ingênuo repete o último valor em todo horizonte", () => {
    expect(previsoesPorOrigem([5, 7, 9], INGENUO, 2)).toEqual([
      [5, 5],
      [7, 7],
      [9, 9],
    ]);
  });

  it("o sazonal repete o mesmo ponto do último período, e espera um período completo", () => {
    const serie = [1, 2, 3, 4, 5, 6, 7];
    const p = previsoesPorOrigem(serie, { tipo: "sazonal", periodo: 3 }, 4);
    expect(p.slice(0, 2)).toEqual([null, null]);
    // Na origem 2 (valores 1, 2, 3): os próximos são 1, 2, 3 e de novo 1.
    expect(p[2]).toEqual([1, 2, 3, 1]);
    expect(p[6]).toEqual([5, 6, 7, 5]);
  });

  it("Holt com alfa 1 e beta 0 é o ingênuo", () => {
    const serie = [10, 12, 9, 15, 11];
    expect(previsoesPorOrigem(serie, { tipo: "holt", alfa: 1, beta: 0, phi: 1 }, 3)).toEqual(
      previsoesPorOrigem(serie, INGENUO, 3),
    );
  });

  it("Holt com alfa e beta 1 continua uma reta sem erro; amortecido, a tendência encolhe", () => {
    const reta = [10, 13, 16, 19];
    expect(previsoesPorOrigem(reta, { tipo: "holt", alfa: 1, beta: 1, phi: 1 }, 3).at(-1)).toEqual([
      22, 25, 28,
    ]);
    const amortecida = previsoesPorOrigem(reta, { tipo: "holt", alfa: 1, beta: 1, phi: 0.5 }, 2);
    // Na última origem a tendência amortecida vale 3·0,5 + … ; o passo seguinte soma metade do anterior.
    const [h1, h2] = amortecida.at(-1)!;
    expect(h2! - h1!).toBeCloseTo((h1! - 19) / 2);
  });

  it.each([
    [{ tipo: "holt", alfa: 0, beta: 0, phi: 1 }],
    [{ tipo: "holt", alfa: 0.5, beta: 1.5, phi: 1 }],
    [{ tipo: "holt", alfa: 0.5, beta: 0, phi: 0 }],
    [{ tipo: "sazonal", periodo: 0 }],
  ] as [Modelo][])("recusa parâmetros fora do intervalo: %j", (modelo) => {
    expect(() => previsoesPorOrigem([1, 2], modelo, 1)).toThrow(RangeError);
  });
});

describe("medirErro", () => {
  it("mede o erro absoluto e o percentual por horizonte, a partir do histórico mínimo", () => {
    // Ingênuo sobre 10, 20, 10, 20: cada passo erra 10; dois passos à frente acerta.
    const e = medirErro([10, 20, 10, 20], INGENUO, 2, 2);
    // Origens 1 e 2 para o 1º dia (previsto 20 e 10, real 10 e 20); origem 1 para o 2º (previsto 20, real 20).
    expect(e.amostras).toEqual([2, 1]);
    expect(e.mae).toEqual([10, 0]);
    expect(e.mape[0]).toBeCloseTo((10 / 10 + 10 / 20) / 2);
  });

  it("sem amostra, o erro é nulo; somarErros junta séries pelo número de amostras", () => {
    const curta = medirErro([1, 2], INGENUO, 3, 2);
    expect(curta.mae).toEqual([null, null, null]);
    const a = medirErro([10, 20, 30], INGENUO, 1, 1).somas;
    const b = medirErro([5, 5], INGENUO, 1, 1).somas;
    expect(somarErros([a, b], 1).mae).toEqual([(10 + 10 + 0) / 3]);
  });
});

describe("preverBacklog", () => {
  const parametros = { modelo: INGENUO, horizonte: 3, historicoMinimo: 4 };

  it("sem o histórico mínimo, não prevê nada", () => {
    expect(preverBacklog([5, 6, 7], parametros)).toEqual([]);
  });

  it("prevê a partir do último ponto, com o erro de cada horizonte, e nunca abaixo de zero", () => {
    expect(preverBacklog([5, 6, 7, 8, 9], parametros)).toEqual([
      { horizonte: 1, previsto: 9, erroMedio: 1 },
      { horizonte: 2, previsto: 9, erroMedio: null },
      { horizonte: 3, previsto: 9, erroMedio: null },
    ]);
    const queda = {
      modelo: { tipo: "holt", alfa: 1, beta: 1, phi: 1 } as Modelo,
      horizonte: 3,
      historicoMinimo: 2,
    };
    expect(preverBacklog([4, 2], queda).map((p) => p.previsto)).toEqual([0, 0, 0]);
  });
});

describe("proximosDiasUteis", () => {
  it("pula sábado e domingo", () => {
    expect(proximosDiasUteis("2026-01-08", 4)).toEqual([
      "2026-01-09",
      "2026-01-12",
      "2026-01-13",
      "2026-01-14",
    ]);
  });
});

describe("preverBacklogDoDia", () => {
  const parametros = { modelo: INGENUO, horizonte: 2, historicoMinimo: 2 };

  it("prevê cada região e o total, e a região que falta num dia conta zero", () => {
    const r = preverBacklogDoDia(
      [{ dia: "2026-01-08", abertos: { R01: 3 } }],
      { dia: "2026-01-09", abertos: { R01: 4, R02: 6 } },
      parametros,
    );
    expect(r.modelo).toBe("ingênuo");
    expect(r.abertos).toEqual({ R01: 4, R02: 6 });
    expect(r.pontos).toEqual([
      { regiao: "R01", horizonte: 1, dia: "2026-01-12", previsto: 4, erroMedio: null },
      { regiao: "R01", horizonte: 2, dia: "2026-01-13", previsto: 4, erroMedio: null },
      { regiao: "R02", horizonte: 1, dia: "2026-01-12", previsto: 6, erroMedio: null },
      { regiao: "R02", horizonte: 2, dia: "2026-01-13", previsto: 6, erroMedio: null },
      { regiao: TOTAL, horizonte: 1, dia: "2026-01-12", previsto: 10, erroMedio: null },
      { regiao: TOTAL, horizonte: 2, dia: "2026-01-13", previsto: 10, erroMedio: null },
    ]);
  });

  it("com uma gravação só, abaixo do histórico mínimo, guarda o backlog sem previsão", () => {
    const r = preverBacklogDoDia([], { dia: "2026-01-09", abertos: { R01: 4 } }, parametros);
    expect(r.pontos).toEqual([]);
  });
});
