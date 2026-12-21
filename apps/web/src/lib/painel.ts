import type { ResultadoDoFunil } from "@orvalia/db";
import type { MetricaDeVolume } from "@orvalia/engine";
import { ROTAS } from "./rotas.ts";

/**
 * Nomes e contas do painel (#127) que não dependem do banco nem do navegador: o funil da RN-01 como degraus, os nomes
 * das métricas de volume e o endereço de uma execução.
 */

/** Cada motivo do funil, na ordem dos filtros da RN-01 (`RESULTADOS_DO_FUNIL`), como a tela o chama. */
export const NOMES_DO_FUNIL: Record<ResultadoDoFunil, string> = {
  parceiro_fora_da_carteira: "Parceiro fora da carteira",
  area_fora_do_funil: "Área fora do funil",
  status_fora_do_funil: "Status fora do funil",
  data_deposito_invalida: "Data de depósito inválida",
  backlog: "Depósito de ano anterior (backlog)",
  ano_sem_base: "Ano sem base",
  protocolo_invalido: "Protocolo inválido",
  ja_acompanhado: "Já está num destino",
  repetido: "Repetido no extrato",
  valor_ilegivel: "Valor ilegível",
  novo: "Novos no acompanhamento",
};

export interface DegrauDoFunil {
  resultado: ResultadoDoFunil;
  nome: string;
  /** As linhas que este filtro barrou (em `novo`, as que entraram). */
  linhas: number;
  /** As linhas que seguem depois deste filtro. */
  restantes: number;
}

/**
 * O funil como degraus: cada filtro tira as linhas que barrou, e o que sobra no fim são os novos. Uma linha recebe o
 * primeiro motivo que a barra (RN-01), então as contagens se somam sem repetir linha.
 */
export function degrausDoFunil(
  total: number,
  etapas: readonly { resultado: ResultadoDoFunil; linhas: number }[],
): DegrauDoFunil[] {
  let restantes = total;
  return etapas.map(({ resultado, linhas }) => {
    if (resultado !== "novo") restantes -= linhas;
    return { resultado, nome: NOMES_DO_FUNIL[resultado], linhas, restantes };
  });
}

export const NOMES_DAS_METRICAS: Record<MetricaDeVolume, string> = {
  novos: "Novos",
  atualizados: "Atualizados",
  concluidos: "Concluídos",
  para_devolucao: "Para devolução",
};

/**
 * O endereço da execução do dia (`/execucoes/[id]`), ou nulo enquanto a tela de execuções não existe (#128): a
 * anomalia só vira link quando há para onde ir.
 */
export function enderecoDaExecucao(id: string): string | null {
  const execucoes = ROTAS.find((r) => r.href === "/execucoes");
  return execucoes?.pronta ? `/execucoes/${encodeURIComponent(id)}` : null;
}
