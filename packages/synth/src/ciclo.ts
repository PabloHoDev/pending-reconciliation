import type { Area, Status } from "@orvalia/db";

/**
 * Ciclo de vida de um repasse no ERP: uma cadeia de Markov de área e status, com um passo por dia útil.
 *
 * Cada estado lista para onde o repasse pode ir no dia e com qual probabilidade; o que sobra é a chance de ficar
 * onde está. O caminho comum é triagem → relacionamento ou auditoria → conferência de pagamentos → contas a pagar →
 * conferência fiscal, que é o fim. Há idas e vindas (recusa, contestação, volta para a triagem) para o extrato não
 * ser uma esteira.
 *
 * A reabertura de um concluído (RN-05) não está aqui: ela é sorteada uma vez, na chegada à conclusão, para a taxa
 * ficar perto de 3 % sem depender de quanto tempo o repasse passa concluído.
 */
export type Estado = `${Area}/${Status}`;

export const TRANSICOES: Readonly<Record<Estado, readonly (readonly [Estado, number])[]>> = {
  "TRIAGEM_FINANCEIRA/ABERTO": [
    ["TRIAGEM_FINANCEIRA/RECUSADO", 0.03],
    ["RELACIONAMENTO_PARCEIRO/ABERTO", 0.05],
    ["APOIO_RELACIONAMENTO/ABERTO", 0.02],
    ["AUDITORIA/ABERTO", 0.02],
    ["CONFERENCIA_PAGAMENTOS/ABERTO", 0.03],
  ],
  "TRIAGEM_FINANCEIRA/RECUSADO": [
    ["TRIAGEM_FINANCEIRA/ABERTO", 0.05],
    ["RELACIONAMENTO_PARCEIRO/ABERTO", 0.04],
  ],
  "TRIAGEM_FINANCEIRA/ENCERRADO": [["CONFERENCIA_PAGAMENTOS/ABERTO", 0.1]],
  "TRIAGEM_FINANCEIRA/CONTESTADO": [["TRIAGEM_FINANCEIRA/ABERTO", 0.1]],

  "RELACIONAMENTO_PARCEIRO/ABERTO": [
    ["RELACIONAMENTO_PARCEIRO/ENCERRADO", 0.04],
    ["RELACIONAMENTO_PARCEIRO/CONTESTADO", 0.01],
    ["RELACIONAMENTO_PARCEIRO/RECUSADO", 0.01],
    ["TRIAGEM_FINANCEIRA/ABERTO", 0.02],
  ],
  "RELACIONAMENTO_PARCEIRO/RECUSADO": [["RELACIONAMENTO_PARCEIRO/ABERTO", 0.05]],
  "RELACIONAMENTO_PARCEIRO/ENCERRADO": [["CONTAS_A_PAGAR/ABERTO", 0.05]],
  "RELACIONAMENTO_PARCEIRO/CONTESTADO": [["CONTAS_A_PAGAR/ABERTO", 0.04]],

  "APOIO_RELACIONAMENTO/ABERTO": [
    ["APOIO_RELACIONAMENTO/ENCERRADO", 0.04],
    ["APOIO_RELACIONAMENTO/RECUSADO", 0.01],
    ["RELACIONAMENTO_PARCEIRO/ABERTO", 0.03],
  ],
  "APOIO_RELACIONAMENTO/RECUSADO": [["APOIO_RELACIONAMENTO/ABERTO", 0.05]],
  "APOIO_RELACIONAMENTO/ENCERRADO": [["CONTAS_A_PAGAR/ABERTO", 0.05]],
  "APOIO_RELACIONAMENTO/CONTESTADO": [["CONTAS_A_PAGAR/ABERTO", 0.04]],

  "AUDITORIA/ABERTO": [
    ["AUDITORIA/ENCERRADO", 0.04],
    ["AUDITORIA/RECUSADO", 0.01],
    ["TRIAGEM_FINANCEIRA/ABERTO", 0.02],
  ],
  "AUDITORIA/RECUSADO": [["TRIAGEM_FINANCEIRA/ABERTO", 0.05]],
  "AUDITORIA/ENCERRADO": [["CONFERENCIA_PAGAMENTOS/ABERTO", 0.08]],
  "AUDITORIA/CONTESTADO": [["AUDITORIA/ABERTO", 0.1]],

  "CONFERENCIA_PAGAMENTOS/ABERTO": [
    ["CONTAS_A_PAGAR/ABERTO", 0.08],
    ["CONFERENCIA_PAGAMENTOS/CONTESTADO", 0.01],
  ],
  "CONFERENCIA_PAGAMENTOS/RECUSADO": [["CONFERENCIA_PAGAMENTOS/ABERTO", 0.1]],
  "CONFERENCIA_PAGAMENTOS/ENCERRADO": [["CONTAS_A_PAGAR/ABERTO", 0.1]],
  "CONFERENCIA_PAGAMENTOS/CONTESTADO": [["CONFERENCIA_PAGAMENTOS/ABERTO", 0.1]],

  "CONTAS_A_PAGAR/ABERTO": [["CONTAS_A_PAGAR/ENCERRADO", 0.1]],
  "CONTAS_A_PAGAR/RECUSADO": [["CONTAS_A_PAGAR/ABERTO", 0.1]],
  "CONTAS_A_PAGAR/ENCERRADO": [["CONFERENCIA_FISCAL/ABERTO", 0.1]],
  "CONTAS_A_PAGAR/CONTESTADO": [["CONTAS_A_PAGAR/ABERTO", 0.1]],

  "CONFERENCIA_FISCAL/ABERTO": [["CONFERENCIA_FISCAL/ENCERRADO", 0.1]],
  "CONFERENCIA_FISCAL/RECUSADO": [["CONFERENCIA_FISCAL/ABERTO", 0.1]],
  /** Fim do ciclo: depois de um tempo aqui, o repasse sai do extrato. */
  "CONFERENCIA_FISCAL/ENCERRADO": [],
  "CONFERENCIA_FISCAL/CONTESTADO": [["CONFERENCIA_FISCAL/ABERTO", 0.1]],
};

export const ESTADO_FINAL: Estado = "CONFERENCIA_FISCAL/ENCERRADO";

/** Onde nasce um repasse novo, com o peso de cada estado. A auditoria fica fora do funil da CRP (RN-01). */
export const ESTADOS_INICIAIS: readonly (readonly [Estado, number])[] = [
  ["TRIAGEM_FINANCEIRA/ABERTO", 0.7],
  ["RELACIONAMENTO_PARCEIRO/ABERTO", 0.15],
  ["APOIO_RELACIONAMENTO/ABERTO", 0.1],
  ["AUDITORIA/ABERTO", 0.05],
];

/** Para onde vai um concluído que reabre: volta para a triagem ou para o relacionamento. */
export const ESTADOS_DE_REABERTURA: readonly (readonly [Estado, number])[] = [
  ["TRIAGEM_FINANCEIRA/ABERTO", 0.6],
  ["RELACIONAMENTO_PARCEIRO/ABERTO", 0.4],
];

const CONFERENCIAS: readonly string[] = [
  "CONFERENCIA_PAGAMENTOS",
  "CONTAS_A_PAGAR",
  "CONFERENCIA_FISCAL",
];
const RELACIONAMENTO: readonly string[] = ["RELACIONAMENTO_PARCEIRO", "APOIO_RELACIONAMENTO"];

/**
 * Se o estado conta como Concluído para a CRP (RN-04). É uma cópia de propósito da regra do motor e do banco: o
 * gerador não importa o motor, para o gabarito não herdar um bug dele.
 */
export function ehConcluido(estado: Estado): boolean {
  const [area = "", status = ""] = estado.split("/");
  if (CONFERENCIAS.includes(area)) return status !== "RECUSADO";
  if (RELACIONAMENTO.includes(area)) return status === "ENCERRADO" || status === "CONTESTADO";
  return false;
}

export function separar(estado: Estado): { area: Area; status: Status } {
  const [area, status] = estado.split("/") as [Area, Status];
  return { area, status };
}
