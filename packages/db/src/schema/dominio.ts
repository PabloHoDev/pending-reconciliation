/**
 * Vocabulário do domínio da CRP (docs/negocio-orvalia.md, seção 2).
 * É a fonte única dos valores usados pelos enums do banco e pelo motor.
 */

export const AREAS = [
  "TRIAGEM_FINANCEIRA",
  "APOIO_RELACIONAMENTO",
  "RELACIONAMENTO_PARCEIRO",
  "AUDITORIA",
  "CONFERENCIA_PAGAMENTOS",
  "CONTAS_A_PAGAR",
  "CONFERENCIA_FISCAL",
] as const;
export type Area = (typeof AREAS)[number];

export const STATUS = ["ABERTO", "RECUSADO", "ENCERRADO", "CONTESTADO"] as const;
export type Status = (typeof STATUS)[number];

/** RN-04: derivada de área + status, nunca digitada. */
export const FASES = ["EM_AUDITORIA", "TRIAGEM_FINANCEIRA", "CONCLUIDO", "EM_TRATATIVA"] as const;
export type Fase = (typeof FASES)[number];

/** ADR-0003: cada protocolo está em exatamente um destino. */
export const DESTINOS = ["acompanhamento", "arquivo", "devolucao"] as const;
export type Destino = (typeof DESTINOS)[number];

/** RN-02: a base 2024-2025 não recebe novos. */
export const BASES = ["2026", "2024_2025"] as const;
export type Base = (typeof BASES)[number];

export const EQUIPES = ["hub", "central"] as const;
export type Equipe = (typeof EQUIPES)[number];

export const MODOS_EXECUCAO = ["simulacao", "gravacao"] as const;
export type ModoExecucao = (typeof MODOS_EXECUCAO)[number];

export const SITUACOES_EXECUCAO = [
  "em_andamento",
  "simulada",
  "gravada",
  "gravada_com_pendencia_painel",
  "recusada",
  "erro",
] as const;
export type SituacaoExecucao = (typeof SITUACOES_EXECUCAO)[number];

/** Situações que contam como "o dia já foi gravado" (idempotência). */
export const SITUACOES_GRAVADAS = [
  "gravada",
  "gravada_com_pendencia_painel",
] as const satisfies readonly SituacaoExecucao[];

/** RN-04: áreas de conferência são pós-processo. */
export const AREAS_CONFERENCIA = [
  "CONFERENCIA_PAGAMENTOS",
  "CONTAS_A_PAGAR",
  "CONFERENCIA_FISCAL",
] as const satisfies readonly Area[];

export const AREAS_RELACIONAMENTO = [
  "RELACIONAMENTO_PARCEIRO",
  "APOIO_RELACIONAMENTO",
] as const satisfies readonly Area[];

/**
 * Problemas de qualidade de uma linha do extrato (raw → staging, RN-08). O contrato do motor aponta; o código vai
 * para `staging.problemas`.
 */
export const PROBLEMAS = [
  "protocolo_invalido",
  "parceiro_em_branco",
  "area_em_branco",
  "area_desconhecida",
  "status_em_branco",
  "status_desconhecido",
  "valor_ilegivel",
  "valor_nao_positivo",
  "valor_fora_da_faixa",
  "data_deposito_invalida",
  "data_entrada_invalida",
  "repetido",
] as const;
export type Problema = (typeof PROBLEMAS)[number];

/**
 * O destino de cada linha no funil de protocolo novo (RN-01), na ordem em que os filtros são aplicados: a linha
 * recebe o primeiro motivo que a barra, e `novo` é a que passa por todos. Vai para `audit.funil` e
 * `audit.funil_linhas`.
 */
export const RESULTADOS_DO_FUNIL = [
  "parceiro_fora_da_carteira",
  "area_fora_do_funil",
  "status_fora_do_funil",
  "data_deposito_invalida",
  "backlog",
  "ano_sem_base",
  "protocolo_invalido",
  "ja_acompanhado",
  "repetido",
  "valor_ilegivel",
  "novo",
] as const;
export type ResultadoDoFunil = (typeof RESULTADOS_DO_FUNIL)[number];

/**
 * Os avisos de uma execução (`audit.avisos`): pedem atenção, mas não mudam o resultado da linha. Parceiro parecido
 * (RN-11), depósito num ano que ainda não tem base (RN-01, item 4), concluído que reabriu (RN-05) e protocolo da CRP
 * repetido no extrato (RN-03).
 */
export const TIPOS_DE_AVISO = [
  "parceiro_parecido",
  "ano_sem_base",
  "reaberto",
  "repetido",
] as const;
export type TipoDeAviso = (typeof TIPOS_DE_AVISO)[number];

/** Quem fez uma alteração de protocolo (`audit.alteracoes`): o motor, numa execução, ou um usuário da aplicação. */
export const ORIGENS_DE_ALTERACAO = ["motor", "usuario"] as const;
export type OrigemDeAlteracao = (typeof ORIGENS_DE_ALTERACAO)[number];

/** RN-08: os campos obrigatórios cuja falta é quebra de regra. */
export const CAMPOS_OBRIGATORIOS = ["area", "status"] as const;
export type CampoObrigatorio = (typeof CAMPOS_OBRIGATORIOS)[number];

/**
 * RN-08: onde a quebra apareceu. `extrato`: a linha do dia veio em branco, e a CRP manteve o valor (vazio nunca
 * apaga). `crp`: o campo continua em branco na CRP depois da atualização.
 */
export const ORIGENS_DE_QUEBRA = ["extrato", "crp"] as const;
export type OrigemDeQuebra = (typeof ORIGENS_DE_QUEBRA)[number];
