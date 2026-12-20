import {
  ANO_DA_BASE_ATUAL,
  avancarDia,
  defeitoDoDia,
  ehConcluido,
  gerarMundo,
  iniciarErp,
  type Estado,
} from "@orvalia/synth";
import {
  medirErro,
  PARAMETROS_PREVISAO,
  somarErros,
  type ErroPorHorizonte,
  type Modelo,
  type SomasDeErro,
} from "../previsao.ts";

/** Os modelos da comparação: os dois ingênuos, a suavização simples e uma grade do Holt amortecido. */
export function modelosDaComparacao(): Modelo[] {
  const modelos: Modelo[] = [{ tipo: "ingenuo" }, { tipo: "sazonal", periodo: 5 }];
  for (const alfa of [0.2, 0.5, 0.8]) modelos.push({ tipo: "holt", alfa, beta: 0, phi: 1 });
  for (const alfa of [0.3, 0.5, 0.8])
    for (const beta of [0.05, 0.1, 0.3])
      for (const phi of [0.8, 0.9, 0.98, 1]) modelos.push({ tipo: "holt", alfa, beta, phi });
  return modelos;
}

const AREAS_DO_FUNIL = new Set([
  "TRIAGEM_FINANCEIRA",
  "APOIO_RELACIONAMENTO",
  "RELACIONAMENTO_PARCEIRO",
]);
const STATUS_DO_FUNIL = new Set(["ABERTO", "RECUSADO"]);

export interface SeriesDeBacklog {
  /** Backlog total ao fim de cada dia gravado. */
  total: number[];
  /** O mesmo, por região. */
  porRegiao: Map<string, number[]>;
}

/**
 * O backlog que a CRP teria a cada dia gravado, tirado do gerador sem rodar o motor (que levaria ~6 s por dia):
 *
 * - a carga inicial é a carteira no ERP na implantação; quem está concluído vai direto para o arquivo;
 * - um repasse da carteira entra no acompanhamento no primeiro dia gravado em que passa pelo funil (RN-01: área e
 *   status do funil e depósito no ano da base atual);
 * - quem conclui vai para o arquivo e não volta, nem se reabrir (RN-06);
 * - dia recusado pelas travas não grava, então não vira ponto, e o que mudou nele aparece na gravação seguinte.
 *
 * Fica de fora o que depende das equipes (devoluções, ~1 %) e os defeitos de linha, que só atrasam um protocolo novo
 * para o dia seguinte. O que importa para comparar os modelos é a dinâmica: entradas com sazonalidade e picos,
 * conclusões pela cadeia de Markov do ERP.
 */
export function seriesDoGerador(
  semente: number,
  diasUteis: number,
  inicio = "2026-01-05",
): SeriesDeBacklog {
  const mundo = gerarMundo(semente);
  const regiaoDe = new Map(mundo.carteira.map((p) => [p.codigo, p.regiao]));
  const erp = iniciarErp(mundo, inicio);
  const acompanhamento = new Map<string, string>();
  const arquivo = new Set<string>();
  for (const r of erp.repasses.values()) {
    const regiao = regiaoDe.get(r.parceiro);
    if (regiao === undefined) continue;
    if (ehConcluido(`${r.area}/${r.status}` as Estado)) arquivo.add(r.protocolo);
    else acompanhamento.set(r.protocolo, regiao);
  }

  const regioes = [...new Set(regiaoDe.values())].sort();
  const series: SeriesDeBacklog = {
    total: [],
    porRegiao: new Map(regioes.map((r) => [r, []])),
  };
  for (let i = 0; i < diasUteis; i++) {
    const { dia } = avancarDia(erp);
    if (defeitoDoDia(semente, dia) !== null) continue;
    for (const r of erp.repasses.values()) {
      const regiao = regiaoDe.get(r.parceiro);
      if (regiao === undefined || arquivo.has(r.protocolo)) continue;
      const concluido = ehConcluido(`${r.area}/${r.status}` as Estado);
      if (acompanhamento.has(r.protocolo)) {
        if (concluido) {
          acompanhamento.delete(r.protocolo);
          arquivo.add(r.protocolo);
        }
      } else if (
        !concluido &&
        AREAS_DO_FUNIL.has(r.area) &&
        STATUS_DO_FUNIL.has(r.status) &&
        Number(r.dataDeposito.slice(0, 4)) === ANO_DA_BASE_ATUAL
      ) {
        acompanhamento.set(r.protocolo, regiao);
      }
    }
    // Quem saiu do ERP já tinha concluído: sai do extrato 20 dias úteis depois do fim do ciclo.
    for (const protocolo of acompanhamento.keys()) {
      if (!erp.repasses.has(protocolo)) {
        acompanhamento.delete(protocolo);
        arquivo.add(protocolo);
      }
    }
    series.total.push(acompanhamento.size);
    const contagem = new Map(regioes.map((r) => [r, 0]));
    for (const regiao of acompanhamento.values())
      contagem.set(regiao, (contagem.get(regiao) ?? 0) + 1);
    for (const r of regioes) series.porRegiao.get(r)?.push(contagem.get(r) ?? 0);
  }
  return series;
}

export interface ResultadoDoModelo {
  modelo: Modelo;
  total: ErroPorHorizonte;
  regioes: ErroPorHorizonte;
}

export interface AvaliacaoDePrevisao {
  sementes: number;
  /** Pontos por série (dias gravados). */
  pontos: number;
  /** Backlog total médio, para dar escala ao erro. */
  backlogMedio: number;
  resultados: ResultadoDoModelo[];
}

/** Mede o erro de cada modelo, por horizonte, sobre as séries de várias sementes (total e por região). */
export function avaliarPrevisao(
  sementes: readonly number[],
  diasUteis: number,
  modelos: readonly Modelo[] = modelosDaComparacao(),
): AvaliacaoDePrevisao {
  const { horizonte, historicoMinimo } = PARAMETROS_PREVISAO;
  const todas = sementes.map((s) => seriesDoGerador(s, diasUteis));
  const pontos = todas[0]?.total.length ?? 0;
  const soma = todas.reduce((s, x) => s + x.total.reduce((a, b) => a + b, 0), 0);
  const quantos = todas.reduce((s, x) => s + x.total.length, 0);
  const resultados = modelos.map((modelo) => {
    const totais: SomasDeErro[] = [];
    const regioes: SomasDeErro[] = [];
    for (const series of todas) {
      totais.push(medirErro(series.total, modelo, horizonte, historicoMinimo).somas);
      for (const serie of series.porRegiao.values()) {
        regioes.push(medirErro(serie, modelo, horizonte, historicoMinimo).somas);
      }
    }
    return {
      modelo,
      total: somarErros(totais, horizonte),
      regioes: somarErros(regioes, horizonte),
    };
  });
  return {
    sementes: sementes.length,
    pontos,
    backlogMedio: quantos === 0 ? 0 : soma / quantos,
    resultados,
  };
}
