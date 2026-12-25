/**
 * Busca de termos sensíveis (CONTRIBUTING, "Antes de cada push").
 *
 * Funções puras, sem Git nem disco: quem lê arquivos e histórico é `checar-termos.ts`. Os termos nunca
 * aparecem na saída; cada achado diz só o número do termo na lista local.
 */

export interface Termo {
  /** Posição na lista (1, 2, 3…), contando só as linhas que são termo. */
  numero: number;
  /** Termo já dobrado (sem acento, em minúsculas). */
  dobrado: string;
  /** `=TERMO` na lista: só casa com a palavra inteira. */
  palavraInteira: boolean;
}

export interface Achado {
  termo: number;
  linha: number;
}

/** Tira acento e caixa, para "Conciliação" e "CONCILIACAO" serem o mesmo termo. */
export function dobrar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/**
 * Lê a lista: um termo por linha. Linhas vazias e começadas por `#` são ignoradas. `=TERMO` casa só com a
 * palavra inteira, para siglas curtas não acusarem pedaço de outra palavra.
 */
export function lerTermos(conteudo: string): Termo[] {
  const termos: Termo[] = [];
  for (const bruta of conteudo.split(/\r?\n/)) {
    const linha = bruta.trim();
    if (linha === "" || linha.startsWith("#")) continue;
    const palavraInteira = linha.startsWith("=");
    const dobrado = dobrar(palavraInteira ? linha.slice(1).trim() : linha);
    if (dobrado === "") continue;
    termos.push({ numero: termos.length + 1, dobrado, palavraInteira });
  }
  return termos;
}

const escapar = (texto: string) => texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Devolve uma função que acha, num texto, cada termo e a linha onde ele aparece. */
export function criarBuscador(termos: readonly Termo[]): (texto: string) => Achado[] {
  const padroes = termos.map((t) => ({
    numero: t.numero,
    regex: new RegExp(
      t.palavraInteira
        ? `(?<![\\p{L}\\p{N}])${escapar(t.dobrado)}(?![\\p{L}\\p{N}])`
        : escapar(t.dobrado),
      "u",
    ),
  }));

  return (texto) => {
    const achados: Achado[] = [];
    dobrar(texto)
      .split(/\r?\n/)
      .forEach((linha, i) => {
        for (const { numero, regex } of padroes) {
          if (regex.test(linha)) achados.push({ termo: numero, linha: i + 1 });
        }
      });
    return achados;
  };
}

/** Arquivo binário (imagem, planilha) não é texto para buscar: tem byte nulo no começo. */
export function pareceBinario(conteudo: Uint8Array): boolean {
  return conteudo.subarray(0, 8000).includes(0);
}

/**
 * O caminho de um arquivo também pode ter um termo (#173). Nesse caso o caminho é um achado e não vai para a saída,
 * que no CI fica no log de um repositório público: no lugar dele, só "(caminho omitido)".
 */
export function caminhoSeguro(
  caminho: string,
  buscar: (texto: string) => Achado[],
): { onde: string; termosNoCaminho: number[] } {
  const termosNoCaminho = [...new Set(buscar(caminho).map((a) => a.termo))];
  return termosNoCaminho.length === 0
    ? { onde: caminho, termosNoCaminho }
    : { onde: "(caminho omitido)", termosNoCaminho };
}
