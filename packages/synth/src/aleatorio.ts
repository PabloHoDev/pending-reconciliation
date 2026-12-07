/**
 * Gerador pseudoaleatório com semente, sem dependência externa.
 *
 * Cada parte do mundo sorteia na sua própria sequência, identificada por um rótulo
 * (`derivar("parceiros")`). Assim, acrescentar um sorteio numa parte não desloca os números das
 * outras, e o mundo de uma semente continua o mesmo quando o gerador cresce.
 *
 * Algoritmo: sfc32, semeado com o hash cyrb128 de "semente/rótulo".
 */
export interface Aleatorio {
  /** Número em [0, 1). */
  proximo(): number;
  /** Inteiro em [min, max], com os dois extremos. */
  inteiro(min: number, max: number): number;
  /** Verdadeiro com probabilidade `p`. */
  chance(p: number): boolean;
  escolher<T>(lista: readonly T[]): T;
  /** Cópia embaralhada (Fisher-Yates); a lista original não muda. */
  embaralhar<T>(lista: readonly T[]): T[];
  /** Sequência independente, identificada pelo rótulo. */
  derivar(rotulo: string): Aleatorio;
}

export function criarAleatorio(semente: number, rotulo = "raiz"): Aleatorio {
  if (!Number.isSafeInteger(semente)) {
    throw new RangeError(`A semente precisa ser um inteiro, veio ${semente}`);
  }
  const caminho = `${semente}/${rotulo}`;
  const proximo = sfc32(...cyrb128(caminho));

  const inteiro = (min: number, max: number): number => {
    if (!Number.isInteger(min) || !Number.isInteger(max) || max < min) {
      throw new RangeError(`Intervalo inválido: [${min}, ${max}]`);
    }
    return min + Math.floor(proximo() * (max - min + 1));
  };

  return {
    proximo,
    inteiro,
    chance: (p) => proximo() < p,
    escolher(lista) {
      if (lista.length === 0) throw new RangeError("Não dá para escolher de uma lista vazia");
      return lista[inteiro(0, lista.length - 1)] as (typeof lista)[number];
    },
    embaralhar(lista) {
      const copia = [...lista];
      for (let i = copia.length - 1; i > 0; i--) {
        const j = inteiro(0, i);
        const troca = copia[i] as (typeof copia)[number];
        copia[i] = copia[j] as (typeof copia)[number];
        copia[j] = troca;
      }
      return copia;
    },
    derivar: (filho) => criarAleatorio(semente, `${rotulo}/${filho}`),
  };
}

/** Hash de 128 bits de uma string, usado só para semear o sfc32. */
function cyrb128(texto: string): [number, number, number, number] {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < texto.length; i++) {
    const k = texto.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

function sfc32(a: number, b: number, c: number, d: number): () => number {
  return () => {
    a |= 0;
    b |= 0;
    c |= 0;
    d |= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}
