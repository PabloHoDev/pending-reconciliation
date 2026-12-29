/**
 * Anomalias de volume (docs/negocio-orvalia.md, seção 4; ADR-0007). O volume de cada execução é comparado com o
 * das gravações anteriores, sem limite fixo: z-score robusto (mediana e MAD) numa janela móvel.
 *
 * O volume entra **por dia útil desde a última gravação**: depois de um dia recusado pelas travas, o extrato seguinte
 * traz o movimento de dois dias, e isso não é anomalia.
 *
 * Depois de um dia recusado **pelo volume**, sem confirmação, o extrato seguinte traz de novo o pico que já foi avaliado
 * e mostrado ao operador. Em cada volume que a recusa marcou, o dia seguinte desconta o que ela contou e é avaliado só
 * pelo movimento novo, por dia útil desde ela (#248): a recusa fica com o dia do pico e não passa para os seguintes. Os
 * volumes que ela não marcou seguem por dia útil desde a última gravação, como depois das travas: descontá-los
 * zeraria o dia e faria um alarme para baixo.
 */

/** Os volumes vigiados e a chave de cada um em `audit.execucoes.contagens`. */
export const METRICAS_DE_VOLUME = {
  novos: "novos",
  atualizados: "estados_atualizados",
  concluidos: "estados_concluidos",
  para_devolucao: "estados_para_devolucao",
} as const;

export type MetricaDeVolume = keyof typeof METRICAS_DE_VOLUME;

export const PARAMETROS_ANOMALIA = {
  /** Quantas gravações anteriores entram na comparação. */
  janela: 20,
  /** Com menos gravações anteriores que isto, não há base para dizer o que é normal: nada é marcado. */
  historicoMinimo: 10,
  /** |z| acima disto é anomalia (Iglewicz e Hoaglin). */
  limite: 4,
} as const;

/** 0,6745 é o quantil 75 % da normal: com ele, o MAD fica na escala do desvio padrão. */
const ESCALA_MAD = 0.6745;
/** Sem MAD (metade ou mais dos valores iguais), o desvio absoluto médio vezes √(π/2) faz o mesmo papel. */
const ESCALA_DESVIO_MEDIO = 1.253314;

export interface DiaDeVolume {
  /** Dia de negócio, ISO. */
  dia: string;
  contagens: Readonly<Record<string, number>>;
}

export interface VolumeAvaliado {
  /** O que a execução contou. */
  volume: number;
  /** A parte do volume que a recusa anterior, desde a última gravação, marcou e já avaliou (#248); 0 sem ela. */
  jaAvaliado: number;
  /** O volume novo (sem o já avaliado) dividido pelos dias úteis desde a gravação anterior, ou desde a recusa. */
  porDiaUtil: number;
  /** Mediana do volume por dia útil na janela; nula sem histórico suficiente. */
  mediana: number | null;
  /** Desvio absoluto mediano na janela; nulo sem histórico suficiente. */
  mad: number | null;
  /** z-score robusto; nulo sem histórico suficiente ou sem variação na janela. */
  score: number | null;
  /** A faixa normal do volume por dia útil (|z| até o limite), para o gráfico de controle; nula junto com o score. */
  limiteInferior: number | null;
  limiteSuperior: number | null;
  anomalo: boolean;
}

export interface AvaliacaoDeVolume {
  /** Quantas gravações anteriores entraram na janela. */
  historico: number;
  /** Algum volume fora do normal. */
  anomala: boolean;
  metricas: Record<MetricaDeVolume, VolumeAvaliado>;
}

const DIA_MS = 86_400_000;

/** Dias úteis (segunda a sexta, como o calendário da Orvalia) depois de `de`, até `ate` inclusive. */
export function diasUteisEntre(de: string, ate: string): number {
  const inicio = Date.parse(`${de}T00:00:00Z`);
  const fim = Date.parse(`${ate}T00:00:00Z`);
  if (Number.isNaN(inicio) || Number.isNaN(fim))
    throw new RangeError(`Datas inválidas: ${de}, ${ate}`);
  let uteis = 0;
  for (let t = inicio + DIA_MS; t <= fim; t += DIA_MS) {
    const semana = new Date(t).getUTCDay();
    if (semana !== 0 && semana !== 6) uteis++;
  }
  return uteis;
}

function mediana(valores: readonly number[]): number {
  const v = [...valores].sort((a, b) => a - b);
  const meio = Math.floor(v.length / 2);
  const alto = v[meio] ?? 0;
  return v.length % 2 === 1 ? alto : ((v[meio - 1] ?? alto) + alto) / 2;
}

const arredondar = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Avalia o volume de `atual` contra as gravações `anteriores` (em ordem de dia, todas antes de `atual`). Basta passar
 * as últimas `janela + 1`: a mais antiga serve só para saber quantos dias úteis a seguinte cobriu. `recusa` é a
 * última execução recusada pelo volume depois da última gravação e antes de `atual`, se houver, só com as contagens
 * dos volumes que ela marcou (#248).
 */
export function avaliarVolume(
  anteriores: readonly DiaDeVolume[],
  atual: DiaDeVolume,
  recusa?: DiaDeVolume,
): AvaliacaoDeVolume {
  const { janela, historicoMinimo, limite } = PARAMETROS_ANOMALIA;
  const dias = [...anteriores, atual];
  // A primeira gravação conhecida não tem anterior: conta como um dia útil, como a primeira depois da implantação.
  const cobertos = dias.map((d, i) => {
    const anterior = dias[i - 1];
    if (anterior === undefined) return 1;
    if (anterior.dia >= d.dia) {
      throw new RangeError(`As gravações precisam vir em ordem de dia: ${anterior.dia}, ${d.dia}`);
    }
    return Math.max(1, diasUteisEntre(anterior.dia, d.dia));
  });
  const ultima = anteriores.at(-1);
  if (
    recusa !== undefined &&
    (recusa.dia >= atual.dia || (ultima !== undefined && recusa.dia <= ultima.dia))
  ) {
    throw new RangeError(
      `A recusa precisa vir entre a última gravação e o dia: ${ultima?.dia ?? "-"}, ${recusa.dia}, ${atual.dia}`,
    );
  }
  const desdeAGravacao = cobertos.at(-1) ?? 1;
  const desdeARecusa =
    recusa === undefined ? 1 : Math.max(1, diasUteisEntre(recusa.dia, atual.dia));
  const inicioDaJanela = Math.max(0, anteriores.length - janela);
  const historico = anteriores.length - inicioDaJanela;

  const metricas = {} as Record<MetricaDeVolume, VolumeAvaliado>;
  for (const [metrica, chave] of Object.entries(METRICAS_DE_VOLUME) as [
    MetricaDeVolume,
    string,
  ][]) {
    const taxas = dias.map((d, i) => (d.contagens[chave] ?? 0) / (cobertos[i] ?? 1));
    const volume = atual.contagens[chave] ?? 0;
    // O volume que a recusa marcou continua no extrato até alguém gravar: sai o que ela contou, e o resto conta por dia
    // útil desde ela. O que sumiu do extrato desde a recusa não deixa o volume negativo.
    const marcado = recusa?.contagens[chave];
    const jaAvaliado = marcado === undefined ? 0 : Math.min(volume, marcado);
    const porDiaUtil =
      (volume - jaAvaliado) / (marcado === undefined ? desdeAGravacao : desdeARecusa);
    if (historico < historicoMinimo) {
      metricas[metrica] = {
        volume,
        jaAvaliado,
        porDiaUtil: arredondar(porDiaUtil),
        mediana: null,
        mad: null,
        score: null,
        limiteInferior: null,
        limiteSuperior: null,
        anomalo: false,
      };
      continue;
    }
    const base = taxas.slice(inicioDaJanela, anteriores.length);
    const centro = mediana(base);
    const desvios = base.map((x) => Math.abs(x - centro));
    const mad = mediana(desvios);
    const desvioMedio = desvios.reduce((s, x) => s + x, 0) / desvios.length;
    const escala = mad > 0 ? mad / ESCALA_MAD : desvioMedio * ESCALA_DESVIO_MEDIO;
    const score = escala > 0 ? (porDiaUtil - centro) / escala : null;
    metricas[metrica] = {
      volume,
      jaAvaliado,
      porDiaUtil: arredondar(porDiaUtil),
      mediana: arredondar(centro),
      mad: arredondar(mad),
      score: score === null ? null : arredondar(score),
      limiteInferior: score === null ? null : arredondar(centro - limite * escala),
      limiteSuperior: score === null ? null : arredondar(centro + limite * escala),
      anomalo: score !== null && Math.abs(score) > limite,
    };
  }
  return {
    historico,
    anomala: Object.values(metricas).some((m) => m.anomalo),
    metricas,
  };
}

/**
 * A recusa pelo volume como `avaliarVolume` a espera (#248): o dia e só as contagens dos volumes que ela marcou fora
 * do normal.
 */
export function volumesMarcados(recusa: DiaDeVolume, avaliacao: AvaliacaoDeVolume): DiaDeVolume {
  const contagens: Record<string, number> = {};
  for (const [metrica, chave] of Object.entries(METRICAS_DE_VOLUME) as [
    MetricaDeVolume,
    string,
  ][]) {
    if (avaliacao.metricas[metrica]?.anomalo === true)
      contagens[chave] = recusa.contagens[chave] ?? 0;
  }
  return { dia: recusa.dia, contagens };
}
