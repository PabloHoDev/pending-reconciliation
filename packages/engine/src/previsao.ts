/**
 * Previsão de backlog (Etapa 5, #122; ADR-0010). O backlog é quantos protocolos estão no acompanhamento ao fim de
 * cada dia gravado. Uma série por região e uma do total, com um ponto por gravação: dia recusado pelas travas não
 * grava nada, então não vira ponto.
 *
 * Os modelos são os clássicos de série curta, sem dependência nova: o ingênuo (amanhã igual a hoje), o ingênuo
 * sazonal da semana útil e a suavização exponencial (Holt, com tendência amortecida). O erro de cada um é medido por
 * backtest com origem móvel, na própria série: o painel mostra a previsão com o erro que ela teve até aqui.
 */

export type Modelo =
  | { tipo: "ingenuo" }
  /** Repete o mesmo dia útil da semana anterior (5 gravações atrás). */
  | { tipo: "sazonal"; periodo: number }
  /**
   * Holt: nível suavizado por `alfa`, tendência por `beta` e amortecida por `phi` a cada passo à frente. `beta` 0
   * é a suavização exponencial simples (sem tendência); `phi` 1, a tendência reta.
   */
  | { tipo: "holt"; alfa: number; beta: number; phi: number };

export const PARAMETROS_PREVISAO = {
  /**
   * O modelo do painel, escolhido pelo erro medido (`npm run avaliar:previsao`, ADR-0010): nenhum outro bateu o
   * ingênuo, e a suavização simples que empatou com ele não paga a complexidade.
   */
  modelo: { tipo: "ingenuo" } as Modelo,
  /** Quantos dias úteis à frente o painel mostra. */
  horizonte: 10,
  /** Com menos gravações que isto, não há previsão: a série ainda não diz nada. */
  historicoMinimo: 10,
} as const;

function conferirModelo(modelo: Modelo): void {
  if (modelo.tipo === "sazonal" && !(Number.isInteger(modelo.periodo) && modelo.periodo >= 1)) {
    throw new RangeError(`Período sazonal inválido: ${modelo.periodo}`);
  }
  if (modelo.tipo === "holt") {
    const { alfa, beta, phi } = modelo;
    if (!(alfa > 0 && alfa <= 1) || !(beta >= 0 && beta <= 1) || !(phi > 0 && phi <= 1)) {
      throw new RangeError(`Parâmetros de Holt inválidos: alfa ${alfa}, beta ${beta}, phi ${phi}`);
    }
  }
}

/**
 * Para cada origem `t` da série (de 0 a n - 1), a previsão de `t + 1` a `t + horizonte` feita só com os valores até
 * `t`. Uma passada só pela série: o estado do Holt é incremental. A origem sem dado suficiente (o sazonal antes de
 * completar um período) fica `null`.
 */
export function previsoesPorOrigem(
  serie: readonly number[],
  modelo: Modelo,
  horizonte: number,
): (number[] | null)[] {
  conferirModelo(modelo);
  if (!(Number.isInteger(horizonte) && horizonte >= 1)) {
    throw new RangeError(`Horizonte inválido: ${horizonte}`);
  }
  const passos = Array.from({ length: horizonte }, (_, i) => i + 1);
  const saida: (number[] | null)[] = [];

  if (modelo.tipo === "ingenuo") {
    for (const y of serie) saida.push(passos.map(() => y));
    return saida;
  }
  if (modelo.tipo === "sazonal") {
    const { periodo } = modelo;
    serie.forEach((_, t) => {
      if (t + 1 < periodo) {
        saida.push(null);
        return;
      }
      // O mesmo ponto do último período completo: t + h - periodo·⌈h/periodo⌉.
      saida.push(passos.map((h) => serie[t + h - periodo * Math.ceil(h / periodo)] as number));
    });
    return saida;
  }

  const { alfa, beta, phi } = modelo;
  let nivel = 0;
  let tendencia = 0;
  serie.forEach((y, t) => {
    if (t === 0) {
      nivel = y;
      tendencia = 0;
    } else {
      const anterior = nivel;
      nivel = alfa * y + (1 - alfa) * (anterior + phi * tendencia);
      tendencia = beta * (nivel - anterior) + (1 - beta) * phi * tendencia;
    }
    let amortecido = 0;
    let fator = 1;
    saida.push(
      passos.map(() => {
        fator *= phi;
        amortecido += fator;
        return nivel + amortecido * tendencia;
      }),
    );
  });
  return saida;
}

/** O erro de um modelo numa série, por horizonte (1 a `horizonte`). */
export interface ErroPorHorizonte {
  /** Previsões avaliadas em cada horizonte. */
  amostras: number[];
  /** Erro absoluto médio, em protocolos; nulo sem amostra. */
  mae: (number | null)[];
  /** Erro percentual absoluto médio (0,05 = 5 %), só nos pontos com backlog acima de zero; nulo sem amostra. */
  mape: (number | null)[];
}

/**
 * Backtest com origem móvel: a partir da origem `historicoMinimo - 1`, prevê com o que havia até ali e compara com o
 * que veio depois. Devolve também as somas, para juntar várias séries numa medida só (`somarErros`).
 */
export function medirErro(
  serie: readonly number[],
  modelo: Modelo,
  horizonte: number,
  historicoMinimo: number,
): ErroPorHorizonte & { somas: SomasDeErro } {
  const somas: SomasDeErro = {
    absoluto: Array<number>(horizonte).fill(0),
    amostras: Array<number>(horizonte).fill(0),
    percentual: Array<number>(horizonte).fill(0),
    amostrasPercentuais: Array<number>(horizonte).fill(0),
  };
  previsoesPorOrigem(serie, modelo, horizonte).forEach((previsto, t) => {
    if (previsto === null || t + 1 < historicoMinimo) return;
    previsto.forEach((p, i) => {
      const real = serie[t + i + 1];
      if (real === undefined) return;
      const erro = Math.abs(real - p);
      somar(somas.absoluto, i, erro);
      somar(somas.amostras, i, 1);
      if (real > 0) {
        somar(somas.percentual, i, erro / real);
        somar(somas.amostrasPercentuais, i, 1);
      }
    });
  });
  return { ...fecharErros(somas), somas };
}

export interface SomasDeErro {
  absoluto: number[];
  amostras: number[];
  percentual: number[];
  amostrasPercentuais: number[];
}

/** Junta as somas de várias séries e fecha as médias. */
export function somarErros(somas: readonly SomasDeErro[], horizonte: number): ErroPorHorizonte {
  const total: SomasDeErro = {
    absoluto: Array<number>(horizonte).fill(0),
    amostras: Array<number>(horizonte).fill(0),
    percentual: Array<number>(horizonte).fill(0),
    amostrasPercentuais: Array<number>(horizonte).fill(0),
  };
  for (const s of somas) {
    for (let i = 0; i < horizonte; i++) {
      somar(total.absoluto, i, s.absoluto[i] ?? 0);
      somar(total.amostras, i, s.amostras[i] ?? 0);
      somar(total.percentual, i, s.percentual[i] ?? 0);
      somar(total.amostrasPercentuais, i, s.amostrasPercentuais[i] ?? 0);
    }
  }
  return fecharErros(total);
}

function somar(lista: number[], i: number, valor: number): void {
  lista[i] = (lista[i] ?? 0) + valor;
}

function fecharErros(s: SomasDeErro): ErroPorHorizonte {
  const media = (soma: number, n: number | undefined) =>
    n !== undefined && n > 0 ? soma / n : null;
  return {
    amostras: [...s.amostras],
    mae: s.absoluto.map((v, i) => media(v, s.amostras[i])),
    mape: s.percentual.map((v, i) => media(v, s.amostrasPercentuais[i])),
  };
}

/** Uma linha da previsão do painel. */
export interface PontoPrevisto {
  /** Dias úteis à frente do último dia gravado (1 a `horizonte`). */
  horizonte: number;
  previsto: number;
  /** O erro absoluto médio que o modelo teve neste horizonte, nesta série; nulo sem amostra ainda. */
  erroMedio: number | null;
}

/**
 * A previsão do painel para uma série: os próximos `horizonte` dias úteis, cada um com o erro medido. Vazia com
 * menos de `historicoMinimo` gravações. Backlog não fica negativo.
 */
export function preverBacklog(
  serie: readonly number[],
  parametros: {
    modelo: Modelo;
    horizonte: number;
    historicoMinimo: number;
  } = PARAMETROS_PREVISAO,
): PontoPrevisto[] {
  const { modelo, horizonte, historicoMinimo } = parametros;
  if (serie.length < historicoMinimo) return [];
  const ultima = previsoesPorOrigem(serie, modelo, horizonte).at(-1);
  if (!ultima) return [];
  const { mae } = medirErro(serie, modelo, horizonte, historicoMinimo);
  return ultima.map((p, i) => ({
    horizonte: i + 1,
    previsto: Math.max(0, p),
    erroMedio: mae[i] ?? null,
  }));
}

/** O nome do modelo como o painel e a avaliação mostram. */
export function descreverModelo(m: Modelo): string {
  if (m.tipo === "ingenuo") return "ingênuo";
  if (m.tipo === "sazonal") return `ingênuo sazonal (${m.periodo})`;
  if (m.beta === 0) return `suavização simples (α ${m.alfa})`;
  return `Holt (α ${m.alfa}, β ${m.beta}, φ ${m.phi})`;
}

/** A série do total, na previsão, ao lado das regiões. */
export const TOTAL = "TOTAL";

/** O backlog de uma gravação: protocolos no acompanhamento por região, ao fim do dia. */
export interface BacklogDaGravacao {
  dia: string;
  abertos: Readonly<Record<string, number>>;
}

/** O que a gravação guarda em `audit.execucoes.backlog` e o painel lê. */
export interface PrevisaoDeBacklog {
  modelo: string;
  abertos: Record<string, number>;
  /** Vazio enquanto houver menos de `historicoMinimo` gravações. */
  pontos: {
    regiao: string;
    horizonte: number;
    dia: string;
    previsto: number;
    erroMedio: number | null;
  }[];
}

const DIA_MS = 86_400_000;

/** Os `n` dias úteis (segunda a sexta, como o calendário da Orvalia) depois de `dia`. */
export function proximosDiasUteis(dia: string, n: number): string[] {
  const dias: string[] = [];
  let t = Date.parse(`${dia}T00:00:00Z`);
  if (Number.isNaN(t)) throw new RangeError(`Data inválida: ${dia}`);
  while (dias.length < n) {
    t += DIA_MS;
    const semana = new Date(t).getUTCDay();
    if (semana !== 0 && semana !== 6) dias.push(new Date(t).toISOString().slice(0, 10));
  }
  return dias;
}

const umaCasa = (x: number) => Math.round(x * 10) / 10;

/**
 * A previsão de uma gravação: a série de cada região e a do total, das gravações anteriores até hoje, e os próximos
 * dias úteis de cada uma com o erro medido. Uma região que não aparece num dia conta zero.
 */
export function preverBacklogDoDia(
  anteriores: readonly BacklogDaGravacao[],
  hoje: BacklogDaGravacao,
  parametros: { modelo: Modelo; horizonte: number; historicoMinimo: number } = PARAMETROS_PREVISAO,
): PrevisaoDeBacklog {
  const dias = [...anteriores, hoje];
  const regioes = [...new Set(dias.flatMap((d) => Object.keys(d.abertos)))].sort();
  const series = new Map<string, number[]>(
    regioes.map((r) => [r, dias.map((d) => d.abertos[r] ?? 0)]),
  );
  series.set(
    TOTAL,
    dias.map((d) => Object.values(d.abertos).reduce((s, n) => s + n, 0)),
  );
  const proximos = proximosDiasUteis(hoje.dia, parametros.horizonte);
  const pontos: PrevisaoDeBacklog["pontos"] = [];
  for (const [regiao, serie] of series) {
    for (const p of preverBacklog(serie, parametros)) {
      pontos.push({
        regiao,
        horizonte: p.horizonte,
        dia: proximos[p.horizonte - 1] as string,
        previsto: umaCasa(p.previsto),
        erroMedio: p.erroMedio === null ? null : umaCasa(p.erroMedio),
      });
    }
  }
  return { modelo: descreverModelo(parametros.modelo), abertos: { ...hoje.abertos }, pontos };
}
