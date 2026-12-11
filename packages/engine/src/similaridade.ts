/**
 * Medidas de similaridade entre dois nomes já normalizados (`normalizarNome`), de 0 (nada em comum) a 1 (iguais).
 * São as candidatas da resolução de entidades (RN-11): o motor usa uma, escolhida pela avaliação contra o gabarito
 * (`npm run avaliar:matching`, ADR-0005); as outras ficam para a avaliação poder ser refeita.
 *
 * Escritas sem olhar o gerador: a régua do gabarito (`distanciaDeEdicao` do synth) é dele, e o motor não a importa.
 */

/**
 * Edições para transformar `x` em `y`: trocar, inserir ou tirar uma letra. Com `inversao`, inverter duas vizinhas
 * também conta uma (Damerau-Levenshtein na versão OSA); sem, conta duas (Levenshtein).
 */
export function edicoes(x: string, y: string, inversao: boolean): number {
  const a = [...x];
  const b = [...y];
  // Três linhas da tabela bastam: a inversão olha duas para trás.
  let antes = new Array<number>(b.length + 1).fill(0);
  let anterior = Array.from({ length: b.length + 1 }, (_, j) => j);
  let atual = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    atual[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const custo = a[i - 1] === b[j - 1] ? 0 : 1;
      let melhor = Math.min(
        (anterior[j] ?? 0) + 1,
        (atual[j - 1] ?? 0) + 1,
        (anterior[j - 1] ?? 0) + custo,
      );
      if (inversao && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        melhor = Math.min(melhor, (antes[j - 2] ?? 0) + 1);
      }
      atual[j] = melhor;
    }
    [antes, anterior, atual] = [anterior, atual, antes];
  }
  return anterior[b.length] ?? 0;
}

/** 1 menos as edições pelo tamanho do nome maior: uma letra errada pesa menos num nome comprido. */
function porTamanho(x: string, y: string, inversao: boolean): number {
  const maior = Math.max([...x].length, [...y].length);
  return maior === 0 ? 1 : 1 - edicoes(x, y, inversao) / maior;
}

export const levenshtein = (x: string, y: string) => porTamanho(x, y, false);
export const damerau = (x: string, y: string) => porTamanho(x, y, true);

/** Jaro-Winkler: letras em comum perto da mesma posição, com bônus para o começo igual (até 4 letras). */
export function jaroWinkler(x: string, y: string): number {
  const a = [...x];
  const b = [...y];
  if (x === y) return 1;
  if (a.length === 0 || b.length === 0) return 0;
  const janela = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const usadoA = new Array<boolean>(a.length).fill(false);
  const usadoB = new Array<boolean>(b.length).fill(false);
  let comuns = 0;
  for (let i = 0; i < a.length; i++) {
    const fim = Math.min(b.length, i + janela + 1);
    for (let j = Math.max(0, i - janela); j < fim; j++) {
      if (!usadoB[j] && a[i] === b[j]) {
        usadoA[i] = usadoB[j] = true;
        comuns++;
        break;
      }
    }
  }
  if (comuns === 0) return 0;
  let foraDeOrdem = 0;
  let k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!usadoA[i]) continue;
    while (!usadoB[k]) k++;
    if (a[i] !== b[k]) foraDeOrdem++;
    k++;
  }
  const jaro = (comuns / a.length + comuns / b.length + (comuns - foraDeOrdem / 2) / comuns) / 3;
  let prefixo = 0;
  while (prefixo < 4 && a[prefixo] !== undefined && a[prefixo] === b[prefixo]) prefixo++;
  return jaro + prefixo * 0.1 * (1 - jaro);
}

/** Os trigramas do nome, com dois espaços antes e um depois para o começo e o fim contarem. */
function trigramasDe(nome: string): Set<string> {
  const letras = [..."  ", ...nome, " "];
  const trigramas = new Set<string>();
  for (let i = 0; i + 3 <= letras.length; i++) trigramas.add(letras.slice(i, i + 3).join(""));
  return trigramas;
}

/** Jaccard dos trigramas: a parte dos trechos de três letras que os dois nomes têm em comum. */
export function trigramas(x: string, y: string): number {
  const a = trigramasDe(x);
  const b = trigramasDe(y);
  let comuns = 0;
  for (const t of a) if (b.has(t)) comuns++;
  return comuns / (a.size + b.size - comuns);
}

export const MEDIDAS = { levenshtein, damerau, jaroWinkler, trigramas } as const;
export type Medida = keyof typeof MEDIDAS;
