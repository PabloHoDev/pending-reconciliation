import type { ModoExecucao, SituacaoExecucao } from "@orvalia/db";
import { formatarNumero } from "./formatos.ts";

/**
 * As abas da conferência de uma execução (telas.md, `/execucoes/[id]`; negocio-orvalia.md, seção 5), na ordem da
 * planilha que elas substituem. A chave vai na URL (`?aba=`) e no download.
 */
export const ABAS_DA_EXECUCAO = [
  "novos",
  "atualizacoes",
  "conclusao",
  "arquivo",
  "devolucao",
  "quebras",
  "por-parceiro",
  "avisos",
  "descartados",
  "resumo",
] as const;
export type AbaDaExecucao = (typeof ABAS_DA_EXECUCAO)[number];

export const NOMES_DAS_ABAS: Record<AbaDaExecucao, string> = {
  novos: "Novos",
  atualizacoes: "Atualizações",
  conclusao: "Conclusão",
  arquivo: "Para o arquivo",
  devolucao: "Para devolução",
  quebras: "Quebras de regra",
  "por-parceiro": "Por parceiro",
  avisos: "Avisos",
  descartados: "Descartados com motivo",
  resumo: "Resumo",
};

/** A aba pedida na URL, ou a primeira: valor desconhecido não vira erro. */
export function lerAba(valor: string | undefined): AbaDaExecucao {
  return ABAS_DA_EXECUCAO.find((a) => a === valor) ?? "novos";
}

export const FORMATOS_DE_DOWNLOAD = ["xlsx", "csv"] as const;
export type FormatoDeDownload = (typeof FORMATOS_DE_DOWNLOAD)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** O id da execução que veio na URL, já conferido: o banco nunca recebe texto que não é um `uuid`. */
export function lerIdDaExecucao(valor: string): string | undefined {
  const id = valor.toLowerCase();
  return UUID.test(id) ? id : undefined;
}

export const NOMES_DOS_MODOS: Record<ModoExecucao, string> = {
  simulacao: "Simulação",
  gravacao: "Gravação",
};

export const NOMES_DAS_SITUACOES: Record<SituacaoExecucao, string> = {
  em_andamento: "Em andamento",
  simulada: "Simulada",
  gravada: "Gravada",
  gravada_com_pendencia_painel: "Gravada, painel pendente",
  recusada: "Recusada",
  erro: "Erro",
};

/** O aviso em uma frase, a partir do `detalhe` que o motor grava para cada tipo. */
export function descreverAviso(tipo: string, detalhe: Record<string, unknown>): string {
  switch (tipo) {
    case "parceiro_parecido":
      return `"${String(detalhe.parceiro ?? "")}" parece "${String(detalhe.parecidoCom ?? "")}" (similaridade ${formatarNumero(Number(detalhe.similaridade), 2)})`;
    case "ano_sem_base":
      return "Depósito num ano sem base que receba novos (RN-01)";
    case "reaberto":
      return `Deixou de ser concluído; estava em ${String(detalhe.destino ?? "")}${detalhe.dataConclusao ? `, concluído em ${String(detalhe.dataConclusao)}` : ""} (RN-05)`;
    case "repetido":
      return `Repetido no extrato, nas linhas ${Array.isArray(detalhe.linhas) ? detalhe.linhas.join(", ") : ""} (RN-03)`;
    default:
      return tipo;
  }
}

export const NOMES_DOS_AVISOS: Record<string, string> = {
  parceiro_parecido: "Parceiro parecido",
  ano_sem_base: "Ano sem base",
  reaberto: "Reaberto",
  repetido: "Repetido",
};

/**
 * Quantas linhas a aba tem segundo o que o motor contou (`audit.execucoes.contagens` e o funil), para o número de cada
 * guia sem consultar as tabelas. Na simulação, é o que a gravação faria. Sem contagem própria, nada: Por parceiro,
 * Resumo e Quebras de regra (o motor conta protocolos, e a aba lista cada campo em branco).
 */
export function contagemDaAba(
  aba: AbaDaExecucao,
  contagens: Readonly<Record<string, number>>,
  funil: readonly { resultado: string; linhas: number }[],
): number | undefined {
  const de = (chave: string) => contagens[chave];
  switch (aba) {
    case "novos":
      return de("novos");
    case "atualizacoes":
      return de("estados_atualizados");
    case "conclusao":
      return de("estados_concluidos");
    case "arquivo":
      return de("estados_para_arquivo");
    case "devolucao":
      return de("estados_para_devolucao");
    case "avisos": {
      const tipos = [
        "avisos_ano_sem_base",
        "avisos_parceiro_parecido",
        "avisos_reaberto",
        "avisos_repetido",
      ];
      return tipos.some((t) => t in contagens)
        ? tipos.reduce((s, t) => s + (contagens[t] ?? 0), 0)
        : undefined;
    }
    case "descartados": {
      // Sem linha nenhuma no funil, a execução parou antes dele (recusa, erro): não há o que contar.
      if (funil.every((f) => f.linhas === 0)) return undefined;
      return funil.filter((f) => f.resultado !== "novo").reduce((s, f) => s + f.linhas, 0);
    }
    default:
      return undefined;
  }
}

/**
 * As etapas do motor na ordem em que rodam, com o nome do Resumo (#240). O `tempos_ms` é `jsonb`, que guarda as chaves
 * por tamanho e depois em ordem alfabética: a ordem vem daqui, nunca do banco. Etapa nova sem nome aparece no fim, com
 * a chave como veio.
 */
export const ETAPAS_DO_MOTOR = [
  ["limpeza", "Limpeza da janela de 7 dias"],
  ["leitura", "Leitura do arquivo"],
  ["raw", "Carga do extrato em raw"],
  ["contrato", "Contrato do extrato"],
  ["staging", "Carga em staging"],
  ["funil", "Funil (RN-01)"],
  ["gravacao", "Registro do funil e dos avisos"],
  ["estados", "Estados e destinos (RN-03 a RN-08)"],
  ["anomalia", "Anomalia de volume"],
  ["crp", "Gravação na CRP"],
  ["conferencia", "Conferência no destino"],
  ["previsao", "Previsão de backlog"],
  ["painel", "Atualização do painel"],
  ["vacuum", "Devolução do espaço (VACUUM)"],
] as const;

/** As contagens da execução, na ordem do Resumo, com o nome em português (#240). */
export const CONTAGENS_DA_EXECUCAO = [
  ["linhas_em_branco", "Linhas em branco"],
  ["linhas_com_problema", "Linhas com problema de qualidade"],
  ["novos", "Novos"],
  ["estados_no_extrato", "Protocolos da CRP no extrato"],
  ["estados_atualizados", "Atualizados"],
  ["estados_concluidos", "Concluídos"],
  ["estados_reabertos", "Reabertos"],
  ["estados_para_arquivo", "Para o arquivo"],
  ["estados_para_devolucao", "Para devolução"],
  ["estados_devolucao_parcial", "Devolvido em um estágio só"],
  ["estados_quebras", "Protocolos com quebra de regra"],
  ["avisos_parceiro_parecido", "Avisos de parceiro parecido"],
  ["avisos_ano_sem_base", "Avisos de ano sem base"],
  ["avisos_reaberto", "Avisos de reabertura"],
  ["avisos_repetido", "Avisos de protocolo repetido"],
  ["gravados_novos", "Novos gravados na CRP"],
  ["gravadas_mudancas", "Mudanças gravadas na CRP"],
] as const;

/** Contagens que o Resumo já mostra noutra linha. */
const CONTAGENS_REPETIDAS: readonly string[] = ["linhas"];

/**
 * Os pares `[nome, valor]` de um registro, na ordem da lista e com o nome dela. Chave desconhecida vem no fim, como
 * veio: nada do que o motor gravou some da tela.
 */
export function ordenarComNomes(
  registro: Readonly<Record<string, number>>,
  nomes: readonly (readonly [string, string])[],
  ignorar: readonly string[] = [],
): [string, number][] {
  const conhecidas = new Set(nomes.map(([chave]) => chave));
  const pares: [string, number][] = [];
  for (const [chave, nome] of nomes) {
    const valor = registro[chave];
    if (valor !== undefined) pares.push([nome, valor]);
  }
  for (const [chave, valor] of Object.entries(registro).sort(([a], [b]) => a.localeCompare(b))) {
    if (!conhecidas.has(chave) && !ignorar.includes(chave)) pares.push([chave, valor]);
  }
  return pares;
}

export const contagensDoResumo = (contagens: Readonly<Record<string, number>>) =>
  ordenarComNomes(contagens, CONTAGENS_DA_EXECUCAO, CONTAGENS_REPETIDAS);

export const temposDoResumo = (tempos: Readonly<Record<string, number>>) =>
  ordenarComNomes(tempos, ETAPAS_DO_MOTOR);
