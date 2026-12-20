/**
 * Paginação e filtros pela URL, resolvidos no servidor (telas.md, seção 5): a tela lê `?pagina=&tamanho=` e os
 * filtros, consulta só a página no banco (`LIMIT`/`OFFSET`) e manda ao navegador as linhas daquela página.
 *
 * A URL é entrada de visitante: valor fora do esperado volta ao padrão em vez de virar erro, e o tamanho só pode
 * ser um dos de `TAMANHOS_DE_PAGINA`, para ninguém pedir 40 mil linhas de uma vez.
 */

export const TAMANHOS_DE_PAGINA = [25, 50, 100] as const;
export type TamanhoDePagina = (typeof TAMANHOS_DE_PAGINA)[number];
export const TAMANHO_PADRAO: TamanhoDePagina = 50;

/** O que o Next entrega em `searchParams`: cada chave pode vir repetida. */
export type ParametrosDaUrl = Record<string, string | string[] | undefined>;

export interface Paginacao {
  /** Começa em 1. */
  pagina: number;
  tamanho: TamanhoDePagina;
  /** Linhas a pular no banco. */
  deslocamento: number;
}

/** Primeiro valor de uma chave da URL. */
export function lerParametro(parametros: ParametrosDaUrl, chave: string): string | undefined {
  const valor = parametros[chave];
  return Array.isArray(valor) ? valor[0] : valor;
}

function inteiroPositivo(texto: string | undefined): number | undefined {
  if (texto === undefined || !/^\d{1,9}$/.test(texto)) return undefined;
  const numero = Number(texto);
  return numero >= 1 ? numero : undefined;
}

export function lerPaginacao(parametros: ParametrosDaUrl): Paginacao {
  const pagina = inteiroPositivo(lerParametro(parametros, "pagina")) ?? 1;
  const pedido = inteiroPositivo(lerParametro(parametros, "tamanho"));
  const tamanho = TAMANHOS_DE_PAGINA.find((t) => t === pedido) ?? TAMANHO_PADRAO;
  return { pagina, tamanho, deslocamento: (pagina - 1) * tamanho };
}

export function totalDePaginas(totalDeLinhas: number, tamanho: number): number {
  return Math.max(1, Math.ceil(totalDeLinhas / tamanho));
}

/**
 * Href da mesma tela com outros parâmetros, preservando os filtros. `undefined` tira a chave. Mudar um filtro ou o
 * tamanho volta à página 1 (`pagina` some), porque a página antiga pode nem existir no resultado novo.
 */
export function hrefCom(
  caminho: string,
  atuais: ParametrosDaUrl,
  mudancas: Record<string, string | number | undefined>,
): string {
  const busca = new URLSearchParams();
  for (const [chave, valor] of Object.entries(atuais)) {
    if (chave in mudancas) continue;
    for (const item of Array.isArray(valor) ? valor : [valor]) {
      if (item !== undefined) busca.append(chave, item);
    }
  }
  if (!("pagina" in mudancas)) busca.delete("pagina");
  for (const [chave, valor] of Object.entries(mudancas)) {
    if (valor === undefined) continue;
    if (chave === "pagina" && Number(valor) === 1) continue;
    busca.set(chave, String(valor));
  }
  const texto = busca.toString();
  return texto === "" ? caminho : `${caminho}?${texto}`;
}

/** Faixa mostrada no rodapé: `51–100 de 1.234` (o texto formatado fica com quem desenha). */
export function faixaDaPagina(
  paginacao: Paginacao,
  totalDeLinhas: number,
): { de: number; ate: number } {
  if (totalDeLinhas === 0) return { de: 0, ate: 0 };
  const de = Math.min(paginacao.deslocamento + 1, totalDeLinhas);
  return { de, ate: Math.min(paginacao.deslocamento + paginacao.tamanho, totalDeLinhas) };
}
