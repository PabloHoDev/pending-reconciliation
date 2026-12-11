/**
 * Avaliação da resolução de entidades (RN-11) contra o gerador: para cada semente, cada parceiro de fora é um caso,
 * positivo se o gerador o fez parecido com um da carteira. O motor dá a cada caso a maior similaridade com a carteira,
 * e a curva diz, para cada limiar, quantos ele acertaria.
 *
 * É ferramenta de desenvolvimento: importa o `@orvalia/synth`, que o motor só tem como devDependency. A medida e o
 * limiar escolhidos vivem em `parecidos.ts`, que não depende disto.
 */
import { normalizarNome } from "@orvalia/db";
import { gerarMundo } from "@orvalia/synth";
import { MEDIDAS, type Medida } from "../similaridade.ts";

export interface PontoDaCurva {
  limiar: number;
  verdadeirosPositivos: number;
  falsosPositivos: number;
  falsosNegativos: number;
  precisao: number;
  revocacao: number;
  f1: number;
}

export interface AvaliacaoDaMedida {
  medida: Medida;
  positivos: number;
  negativos: number;
  /** Um ponto por limiar, de 0,80 a 0,99. */
  curva: PontoDaCurva[];
  /** O ponto de maior F1; no empate, o de limiar mais alto. */
  melhor: PontoDaCurva;
}

export const LIMIARES = Array.from(
  { length: 20 },
  (_, i) => Math.round((0.8 + i * 0.01) * 100) / 100,
);

/** A maior similaridade de cada parceiro de fora com a carteira, por medida, e se ele é parecido de verdade. */
function casosDaSemente(semente: number, medidas: readonly Medida[]) {
  const mundo = gerarMundo(semente);
  const carteira = mundo.carteira.map((p) => normalizarNome(p.nome));
  return mundo.fora.map((p) => {
    const nome = normalizarNome(p.nome);
    const notas = Object.fromEntries(
      medidas.map((m) => [m, Math.max(...carteira.map((c) => MEDIDAS[m](nome, c)))]),
    ) as Record<Medida, number>;
    return { parecido: p.parecidoCom !== null, notas };
  });
}

function ponto(limiar: number, notas: { parecido: boolean; nota: number }[]): PontoDaCurva {
  let vp = 0;
  let fp = 0;
  let fn = 0;
  for (const { parecido, nota } of notas) {
    const avisa = nota >= limiar;
    if (avisa && parecido) vp++;
    else if (avisa) fp++;
    else if (parecido) fn++;
  }
  const precisao = vp + fp === 0 ? 1 : vp / (vp + fp);
  const revocacao = vp + fn === 0 ? 1 : vp / (vp + fn);
  const f1 = precisao + revocacao === 0 ? 0 : (2 * precisao * revocacao) / (precisao + revocacao);
  return {
    limiar,
    verdadeirosPositivos: vp,
    falsosPositivos: fp,
    falsosNegativos: fn,
    precisao,
    revocacao,
    f1,
  };
}

export function avaliarMatching(
  sementes: readonly number[],
  medidas: readonly Medida[] = Object.keys(MEDIDAS) as Medida[],
): AvaliacaoDaMedida[] {
  const casos = sementes.flatMap((s) => casosDaSemente(s, medidas));
  return medidas.map((medida) => {
    const notas = casos.map((c) => ({ parecido: c.parecido, nota: c.notas[medida] }));
    const curva = LIMIARES.map((l) => ponto(l, notas));
    const melhor = curva.reduce((a, b) => (b.f1 >= a.f1 ? b : a));
    const positivos = notas.filter((n) => n.parecido).length;
    return { medida, positivos, negativos: notas.length - positivos, curva, melhor };
  });
}
