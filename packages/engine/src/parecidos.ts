import { damerau } from "./similaridade.ts";

/**
 * RN-11: um nome do extrato que não está na carteira, mas é muito parecido com um nome dela, vira aviso para revisão
 * do cadastro. A medida e o limiar saíram da avaliação contra o gabarito do gerador (`npm run avaliar:matching`,
 * ADR-0005): Damerau-Levenshtein normalizada pelo nome maior, a partir de 0,94.
 */
export const MEDIDA_DO_MATCHING = "damerau" as const;
export const LIMIAR_PARECIDO = 0.94;

export interface Parecido {
  /** O nome da carteira mais parecido, já normalizado. */
  parecidoCom: string;
  similaridade: number;
}

/**
 * Corte que não muda o resultado: transformar um nome no outro exige ao menos uma edição por letra de diferença no
 * tamanho, então a similaridade nunca passa de `1 - diferença / maior`. Se esse teto já fica abaixo do limiar, a
 * conta inteira não precisa ser feita.
 */
export function podeAlcancarOLimiar(tamanho: number, doOutro: number): boolean {
  const maior = Math.max(tamanho, doOutro);
  return maior === 0 || 1 - Math.abs(tamanho - doOutro) / maior >= LIMIAR_PARECIDO;
}

/**
 * Prepara a busca de parecidos contra a carteira. `foraConhecidos` são os parceiros de fora que a CRP já conhece
 * (`crp.parceiros_fora`): o nome deles não gera aviso, por mais parecido que seja.
 *
 * Um extrato tem dezenas de milhares de linhas, mas poucos milhares de nomes distintos: cada nome é comparado com a
 * carteira uma vez só.
 */
export function criarBuscaDeParecidos(
  carteira: ReadonlySet<string>,
  foraConhecidos: ReadonlySet<string>,
): (nomeNormalizado: string) => Parecido | null {
  const nomes = [...carteira].map((c) => ({ c, tamanho: [...c].length }));
  const cache = new Map<string, Parecido | null>();
  return (nome) => {
    const visto = cache.get(nome);
    if (visto !== undefined) return visto;
    let melhor: Parecido | null = null;
    if (!carteira.has(nome) && !foraConhecidos.has(nome)) {
      const tamanho = [...nome].length;
      for (const { c, tamanho: doOutro } of nomes) {
        if (!podeAlcancarOLimiar(tamanho, doOutro)) continue;
        const similaridade = damerau(nome, c);
        if (
          similaridade >= LIMIAR_PARECIDO &&
          (melhor === null || similaridade > melhor.similaridade)
        ) {
          melhor = { parecidoCom: c, similaridade };
        }
      }
    }
    cache.set(nome, melhor);
    return melhor;
  };
}
