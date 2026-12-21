import { ESTAGIOS_DAS_EQUIPES, FASES, type Fase } from "@orvalia/db";
import { CODIGOS_DE_REGIAO, type Sessao } from "./personas.ts";
import { lerParametro, type ParametrosDaUrl } from "./paginacao.ts";

/**
 * Os filtros da tela de acompanhamento (telas.md, `/acompanhamento`), lidos da URL: a guia da região, a fase, o
 * parceiro, a faixa de idade e o estágio. A URL é entrada de visitante: valor fora do esperado vira "sem filtro",
 * nunca erro, e nada daqui chega ao SQL sem passar por uma lista fechada ou por parâmetro.
 */

/** As faixas de idade que a gestão acompanha, as mesmas de `analytics.mv_aging`. */
export const FAIXAS_DE_IDADE = {
  "ate-30": { rotulo: "Até 30 dias", de: 0, ate: 30 },
  "31-60": { rotulo: "31 a 60 dias", de: 31, ate: 60 },
  "61-90": { rotulo: "61 a 90 dias", de: 61, ate: 90 },
  "acima-de-90": { rotulo: "Acima de 90 dias", de: 91, ate: undefined },
} as const satisfies Record<string, { rotulo: string; de: number; ate: number | undefined }>;
export type FaixaDeIdade = keyof typeof FAIXAS_DE_IDADE;

/** O filtro de estágio que pede os protocolos sem estágio nenhum, nem do hub nem da Central. */
export const SEM_ESTAGIO = "sem";

/** Todo estágio que uma equipe registra no acompanhamento (RN-12), sem repetir os que as duas têm. */
export const ESTAGIOS_DO_FILTRO: readonly string[] = [
  ...new Set([...ESTAGIOS_DAS_EQUIPES.hub, ...ESTAGIOS_DAS_EQUIPES.central]),
];

export const NOMES_DAS_FASES: Record<Fase, string> = {
  EM_TRATATIVA: "Em tratativa",
  EM_AUDITORIA: "Em auditoria",
  TRIAGEM_FINANCEIRA: "Triagem financeira",
  CONCLUIDO: "Concluído",
};

/** Busca por parceiro: um pedaço do nome, sem diferença de maiúsculas. */
export const TAMANHO_MAXIMO_DA_BUSCA = 60;

export interface FiltrosDoAcompanhamento {
  regiao: string;
  fase?: Fase;
  parceiro?: string;
  idade?: FaixaDeIdade;
  /** Um estágio do catálogo, nas duas equipes, ou `SEM_ESTAGIO`. */
  estagio?: string;
}

/** As chaves da URL que são filtro (a paginação fica com `paginacao.ts`). */
export const CHAVES_DOS_FILTROS = ["regiao", "fase", "parceiro", "idade", "estagio"] as const;

const entre = <T extends string>(lista: readonly T[], valor: string | undefined): T | undefined =>
  lista.find((item) => item === valor);

/**
 * A guia aberta: a da URL, se for uma região; senão, a do hub da sessão (ele trabalha a própria região); senão, a
 * primeira. Abrir outra guia é só leitura para o hub: a edição continua presa à região da sessão.
 */
export function regiaoDaGuia(parametros: ParametrosDaUrl, sessao: Sessao | undefined): string {
  const pedida = entre(CODIGOS_DE_REGIAO, lerParametro(parametros, "regiao"));
  if (pedida !== undefined) return pedida;
  return sessao?.persona === "hub" ? sessao.regiao : (CODIGOS_DE_REGIAO[0] ?? "R01");
}

export function lerFiltros(
  parametros: ParametrosDaUrl,
  sessao: Sessao | undefined,
): FiltrosDoAcompanhamento {
  const filtros: FiltrosDoAcompanhamento = { regiao: regiaoDaGuia(parametros, sessao) };
  const fase = entre(FASES, lerParametro(parametros, "fase"));
  if (fase !== undefined) filtros.fase = fase;
  const parceiro = lerParametro(parametros, "parceiro")?.trim();
  if (parceiro && parceiro.length <= TAMANHO_MAXIMO_DA_BUSCA) filtros.parceiro = parceiro;
  const idade = lerParametro(parametros, "idade");
  if (idade !== undefined && Object.hasOwn(FAIXAS_DE_IDADE, idade)) {
    filtros.idade = idade as FaixaDeIdade;
  }
  const estagio = entre([...ESTAGIOS_DO_FILTRO, SEM_ESTAGIO], lerParametro(parametros, "estagio"));
  if (estagio !== undefined) filtros.estagio = estagio;
  return filtros;
}

/** Os filtros como parâmetros da URL, para os links das guias e da paginação os preservarem. */
export function filtrosNaUrl(filtros: FiltrosDoAcompanhamento): Record<string, string> {
  const url: Record<string, string> = { regiao: filtros.regiao };
  for (const chave of ["fase", "parceiro", "idade", "estagio"] as const) {
    const valor = filtros[chave];
    if (valor !== undefined) url[chave] = valor;
  }
  return url;
}

/** `%` e `_` do texto buscado valem como letra, não como curinga do `ILIKE`. */
export function padraoDaBusca(texto: string): string {
  return `%${texto.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
