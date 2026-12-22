import { DEFEITOS_DA_SIMULACAO, type DefeitoDaSimulacao } from "@orvalia/db";
import { hrefCom } from "./paginacao.ts";
import { lerAba } from "./execucoes.ts";

/** #129: o que a tela diz de cada defeito que o visitante pode injetar na simulação. */
export const DEFEITOS_NA_TELA: Record<DefeitoDaSimulacao, { titulo: string; descricao: string }> = {
  nenhum: {
    titulo: "Nenhum",
    descricao:
      "O extrato da última gravação como veio, contra a CRP de agora: mostra o efeito das edições das equipes.",
  },
  extrato_filtrado: {
    titulo: "Extrato filtrado",
    descricao:
      "Só uma amostra das linhas, como um arquivo exportado com filtro. A trava da seção 4 recusa abaixo de 20 mil linhas.",
  },
  extrato_velho: {
    titulo: "Extrato velho",
    descricao:
      "O arquivo do dia gravado antes, com o nome do arquivo de hoje. A trava confere a data dentro do arquivo e recusa.",
  },
};

/** O defeito do formulário, ou nada quando não é um dos conhecidos. */
export function lerDefeito(valor: unknown): DefeitoDaSimulacao | undefined {
  return DEFEITOS_DA_SIMULACAO.find((d) => d === valor);
}

/**
 * Para onde a tela vai depois da simulação: a execução, na aba pedida (ou na primeira), avisando quando o resultado
 * veio do cache. A aba vem do formulário, então passa por `lerAba`.
 */
export function enderecoDoResultado(execucaoId: string, aba: unknown, doCache: boolean): string {
  return hrefCom(
    `/execucoes/${execucaoId}`,
    {},
    {
      aba: lerAba(typeof aba === "string" ? aba : undefined),
      ...(doCache ? { cache: "1" } : {}),
    },
  );
}
