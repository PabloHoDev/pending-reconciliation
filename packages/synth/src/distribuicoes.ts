import type { Aleatorio } from "./aleatorio.ts";

/** Normal padrão (Box-Muller). Gasta dois sorteios por chamada, para a sequência não depender de estado guardado. */
export function normal(a: Aleatorio): number {
  const u = 1 - a.proximo(); // (0, 1]: o log nunca recebe zero
  const v = a.proximo();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Log-normal com a mediana dada: `mediana · e^(σZ)`. Cauda longa à direita, como valor de repasse. */
export function logNormal(a: Aleatorio, mediana: number, sigma: number): number {
  return mediana * Math.exp(sigma * normal(a));
}

/**
 * Contagem de Poisson com média `lambda`. Até 50, o método de Knuth (exato); acima, a aproximação normal, que
 * nesse tamanho já é indistinguível para o que o mundo precisa e não custa `lambda` sorteios.
 */
export function poisson(a: Aleatorio, lambda: number): number {
  if (!(lambda >= 0)) throw new RangeError(`Média inválida: ${lambda}`);
  if (lambda > 50) return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * normal(a)));
  const limite = Math.exp(-lambda);
  let k = 0;
  let produto = a.proximo();
  while (produto > limite) {
    k++;
    produto *= a.proximo();
  }
  return k;
}

/**
 * Escolha com pesos, por busca binária nos pesos acumulados. Devolve uma função para o acúmulo ser feito uma vez
 * só, porque o sorteio de parceiro roda centenas de vezes por dia.
 */
export function escolhaPonderada<T>(
  itens: readonly T[],
  pesos: readonly number[],
): (a: Aleatorio) => T {
  if (itens.length === 0 || itens.length !== pesos.length) {
    throw new RangeError("Itens e pesos precisam ter o mesmo tamanho, maior que zero");
  }
  const acumulados: number[] = [];
  let total = 0;
  for (const peso of pesos) {
    if (!(peso >= 0)) throw new RangeError(`Peso inválido: ${peso}`);
    total += peso;
    acumulados.push(total);
  }
  if (total <= 0) throw new RangeError("A soma dos pesos precisa ser positiva");
  return (a) => {
    const alvo = a.proximo() * total;
    let baixo = 0;
    let alto = acumulados.length - 1;
    while (baixo < alto) {
      const meio = (baixo + alto) >>> 1;
      if ((acumulados[meio] as number) > alvo) alto = meio;
      else baixo = meio + 1;
    }
    return itens[baixo] as T;
  };
}
