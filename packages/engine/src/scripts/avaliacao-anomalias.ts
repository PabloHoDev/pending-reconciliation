import { anomaliaDoDia, avancarDia, defeitoDoDia, gerarMundo, iniciarErp } from "@orvalia/synth";
import {
  avaliarVolume,
  PARAMETROS_ANOMALIA,
  volumesMarcados,
  type DiaDeVolume,
} from "../anomalias.ts";

/** Limiares de |z| da curva; o do motor está entre eles. */
export const LIMIARES_DE_ANOMALIA = [2.5, 3, 3.5, 4, 5, 6] as const;

export interface PontoDaCurvaDeAnomalia {
  limiar: number;
  /** Picos injetados que o limiar marca. */
  verdadeirosPositivos: number;
  /** Dias comuns marcados como anomalia. */
  falsosPositivos: number;
  /** Picos injetados que passam sem marca. */
  falsosNegativos: number;
  precisao: number;
  revocacao: number;
}

export interface AvaliacaoDeAnomalias {
  /** Dias gravados com histórico suficiente para avaliar, somando as sementes. */
  dias: number;
  /** Desses, os de pico injetado. */
  picos: number;
  curva: PontoDaCurvaDeAnomalia[];
}

/**
 * Mede a detecção de anomalias de volume (ADR-0007) contra os picos de novos que o gerador injeta. Para ser rápida,
 * não roda o motor: o volume de novos de cada dia é o de repasses novos da carteira no ERP, e os dias que as travas
 * recusam (defeitos do dia) acumulam para a gravação seguinte, como acontece na CRP. A detecção é a mesma função
 * que o motor usa (`avaliarVolume`).
 */
export function avaliarAnomalias(
  sementes: readonly number[],
  diasUteis: number,
  inicio = "2026-01-05",
): AvaliacaoDeAnomalias {
  const amostras: { score: number | null; pico: boolean }[] = [];
  for (const semente of sementes) {
    const mundo = gerarMundo(semente);
    const carteira = new Set(mundo.carteira.map((p) => p.codigo));
    const erp = iniciarErp(mundo, inicio);
    const gravadas: DiaDeVolume[] = [];
    let acumulado = 0;
    for (let i = 0; i < diasUteis; i++) {
      const eventos = avancarDia(erp);
      acumulado += eventos.novos.filter((p) =>
        carteira.has(erp.repasses.get(p)?.parceiro ?? ""),
      ).length;
      if (defeitoDoDia(semente, eventos.dia) !== null) continue; // recusado: os novos ficam para amanhã
      const atual = { dia: eventos.dia, contagens: { novos: acumulado } };
      const avaliacao = avaliarVolume(gravadas.slice(-(PARAMETROS_ANOMALIA.janela + 1)), atual);
      if (avaliacao.historico >= PARAMETROS_ANOMALIA.historicoMinimo) {
        amostras.push({
          score: avaliacao.metricas.novos.score,
          pico: anomaliaDoDia(semente, eventos.dia) === "pico_de_novos",
        });
      }
      gravadas.push(atual);
      acumulado = 0;
    }
  }
  const picos = amostras.filter((a) => a.pico).length;
  const curva = LIMIARES_DE_ANOMALIA.map((limiar) => {
    const marcado = (a: (typeof amostras)[number]) =>
      a.score !== null && Math.abs(a.score) > limiar;
    const verdadeirosPositivos = amostras.filter((a) => a.pico && marcado(a)).length;
    const falsosPositivos = amostras.filter((a) => !a.pico && marcado(a)).length;
    const falsosNegativos = picos - verdadeirosPositivos;
    const marcados = verdadeirosPositivos + falsosPositivos;
    return {
      limiar,
      verdadeirosPositivos,
      falsosPositivos,
      falsosNegativos,
      precisao: marcados === 0 ? 1 : verdadeirosPositivos / marcados,
      revocacao: picos === 0 ? 1 : verdadeirosPositivos / picos,
    };
  });
  return { dias: amostras.length, picos, curva };
}

export interface AvaliacaoSemConfirmacao {
  /** Dias com histórico suficiente para avaliar, somando as sementes. */
  dias: number;
  /** Picos injetados nesses dias. */
  picos: number;
  /** Picos recusados pelo volume. */
  picosRecusados: number;
  /** Dias comuns recusados pelo volume, logo depois de outra recusa sem gravação no meio: a cascata (#248). */
  recusasEmCascata: number;
  /** Os outros dias comuns recusados pelo volume (alarmes falsos). */
  alarmesFalsos: number;
}

/**
 * O demo sem operador (#248): no limite do motor, ninguém confirma nada. O dia recusado pelo volume não é gravado, e
 * os novos dele ficam para o extrato seguinte, como no ar; o dia seguinte desconta o que a recusa marcou, como o
 * motor. Mede se a recusa fica com o dia do pico ou passa para os seguintes.
 */
export function avaliarSemConfirmacao(
  sementes: readonly number[],
  diasUteis: number,
  inicio = "2026-01-05",
): AvaliacaoSemConfirmacao {
  const r: AvaliacaoSemConfirmacao = {
    dias: 0,
    picos: 0,
    picosRecusados: 0,
    recusasEmCascata: 0,
    alarmesFalsos: 0,
  };
  for (const semente of sementes) {
    const mundo = gerarMundo(semente);
    const carteira = new Set(mundo.carteira.map((p) => p.codigo));
    const erp = iniciarErp(mundo, inicio);
    const gravadas: DiaDeVolume[] = [];
    let acumulado = 0;
    let recusa: DiaDeVolume | undefined;
    for (let i = 0; i < diasUteis; i++) {
      const eventos = avancarDia(erp);
      acumulado += eventos.novos.filter((p) =>
        carteira.has(erp.repasses.get(p)?.parceiro ?? ""),
      ).length;
      if (defeitoDoDia(semente, eventos.dia) !== null) continue; // recusado pelas travas
      const atual = { dia: eventos.dia, contagens: { novos: acumulado } };
      const avaliacao = avaliarVolume(
        gravadas.slice(-(PARAMETROS_ANOMALIA.janela + 1)),
        atual,
        recusa,
      );
      const pico = anomaliaDoDia(semente, eventos.dia) === "pico_de_novos";
      if (avaliacao.historico >= PARAMETROS_ANOMALIA.historicoMinimo) {
        r.dias++;
        if (pico) r.picos++;
        if (avaliacao.anomala) {
          if (pico) r.picosRecusados++;
          else if (recusa !== undefined) r.recusasEmCascata++;
          else r.alarmesFalsos++;
        }
      }
      if (avaliacao.anomala) {
        recusa = volumesMarcados(atual, avaliacao); // ninguém confirma: os novos ficam para amanhã
        continue;
      }
      gravadas.push(atual);
      acumulado = 0;
      recusa = undefined;
    }
  }
  return r;
}
