import { CODIGOS_DE_REGIAO } from "./personas.ts";
import { padraoDaBusca, TAMANHO_MAXIMO_DA_BUSCA } from "./filtros-do-acompanhamento.ts";
import { lerParametro, type ParametrosDaUrl } from "./paginacao.ts";

/**
 * Os filtros das telas de consulta (#131): arquivo, devoluções e quebras de regra. A URL é entrada de visitante:
 * valor fora do esperado vira "sem filtro", nunca erro, e nada chega ao SQL sem passar por uma lista fechada, por um
 * formato conferido ou por parâmetro.
 */

export { padraoDaBusca };

const entre = <T extends string>(lista: readonly T[], valor: string | undefined): T | undefined =>
  lista.find((item) => item === valor);

function lerRegiao(parametros: ParametrosDaUrl): string | undefined {
  return entre(CODIGOS_DE_REGIAO, lerParametro(parametros, "regiao"));
}

function lerParceiro(parametros: ParametrosDaUrl): string | undefined {
  const parceiro = lerParametro(parametros, "parceiro")?.trim();
  return parceiro && parceiro.length <= TAMANHO_MAXIMO_DA_BUSCA ? parceiro : undefined;
}

/** Os filtros como parâmetros da URL, sem as chaves vazias, para a paginação os preservar. */
export function filtrosNaUrl(filtros: object): Record<string, string> {
  return Object.fromEntries(
    Object.entries(filtros)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, String(v)]),
  );
}

// Arquivo (RN-06)

export interface FiltrosDoArquivo {
  /** O ano do depósito: a guia da tela. */
  ano?: number;
  regiao?: string;
  parceiro?: string;
}

export function lerFiltrosDoArquivo(parametros: ParametrosDaUrl): FiltrosDoArquivo {
  const filtros: FiltrosDoArquivo = {};
  const ano = lerParametro(parametros, "ano");
  if (ano !== undefined && /^20\d{2}$/.test(ano)) filtros.ano = Number(ano);
  const regiao = lerRegiao(parametros);
  if (regiao !== undefined) filtros.regiao = regiao;
  const parceiro = lerParceiro(parametros);
  if (parceiro !== undefined) filtros.parceiro = parceiro;
  return filtros;
}

// Devoluções (RN-07)

export const SITUACOES_DA_DEVOLUCAO = [
  "devolvido",
  "marcado_nos_dois",
  "marcado_no_hub",
  "marcado_na_central",
] as const;
export type SituacaoDaDevolucao = (typeof SITUACOES_DA_DEVOLUCAO)[number];

export const NOMES_DAS_SITUACOES_DA_DEVOLUCAO: Record<
  SituacaoDaDevolucao,
  { titulo: string; descricao: string }
> = {
  devolvido: {
    titulo: "Devolvido",
    descricao: "DEVOLVIDO nos dois estágios: a gravação levou para devoluções.",
  },
  marcado_nos_dois: {
    titulo: "Vai na próxima gravação",
    descricao: "DEVOLVIDO nos dois estágios, ainda no acompanhamento: a próxima gravação leva.",
  },
  marcado_no_hub: {
    titulo: "Só o hub marcou",
    descricao: "DEVOLVIDO só no estágio do hub: fica no acompanhamento e entra só na contagem.",
  },
  marcado_na_central: {
    titulo: "Só a Central marcou",
    descricao: "DEVOLVIDO só no estágio da Central: fica no acompanhamento e entra só na contagem.",
  },
};

export interface FiltrosDasDevolucoes {
  situacao?: SituacaoDaDevolucao;
  regiao?: string;
  parceiro?: string;
}

export function lerFiltrosDasDevolucoes(parametros: ParametrosDaUrl): FiltrosDasDevolucoes {
  const filtros: FiltrosDasDevolucoes = {};
  const situacao = entre(SITUACOES_DA_DEVOLUCAO, lerParametro(parametros, "situacao"));
  if (situacao !== undefined) filtros.situacao = situacao;
  const regiao = lerRegiao(parametros);
  if (regiao !== undefined) filtros.regiao = regiao;
  const parceiro = lerParceiro(parametros);
  if (parceiro !== undefined) filtros.parceiro = parceiro;
  return filtros;
}

// Quebras de regra (RN-08)

export const CAMPOS_OBRIGATORIOS_NA_TELA = { area: "Área", status: "Status" } as const;
export type CampoObrigatorio = keyof typeof CAMPOS_OBRIGATORIOS_NA_TELA;

export interface FiltrosDasQuebras {
  campo?: CampoObrigatorio;
  regiao?: string;
  parceiro?: string;
}

export function lerFiltrosDasQuebras(parametros: ParametrosDaUrl): FiltrosDasQuebras {
  const filtros: FiltrosDasQuebras = {};
  const campo = entre(
    Object.keys(CAMPOS_OBRIGATORIOS_NA_TELA) as CampoObrigatorio[],
    lerParametro(parametros, "campo"),
  );
  if (campo !== undefined) filtros.campo = campo;
  const regiao = lerRegiao(parametros);
  if (regiao !== undefined) filtros.regiao = regiao;
  const parceiro = lerParceiro(parametros);
  if (parceiro !== undefined) filtros.parceiro = parceiro;
  return filtros;
}
