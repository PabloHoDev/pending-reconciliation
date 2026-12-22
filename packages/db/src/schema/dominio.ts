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

/**
 * RN-09: as colunas de `crp.protocolos` que as equipes editam, as únicas que a aplicação altera. Toda alteração de
 * origem `usuario` em `audit.alteracoes` é numa delas (`CHECK` da trilha e gatilho `crp.registrar_alteracao_da_equipe`).
 */
export const COLUNAS_DAS_EQUIPES = [
  "analista_hub",
  "estagio_hub",
  "obs_hub",
  "analista_central",
  "estagio_central",
  "obs_central",
] as const;
export type ColunaDasEquipes = (typeof COLUNAS_DAS_EQUIPES)[number];

/** RN-13: as tabelas do cadastro que a gestão da CRP mantém, e o que cada alteração delas foi. */
export const TABELAS_DO_CADASTRO = [
  "equipe",
  "parceiros_carteira",
  "parceiros_fora",
  "parceiro_aliases",
] as const;
export type TabelaDoCadastro = (typeof TABELAS_DO_CADASTRO)[number];
export const OPERACOES_DO_CADASTRO = ["inclusao", "alteracao"] as const;
export type OperacaoDoCadastro = (typeof OPERACOES_DO_CADASTRO)[number];

/** RN-08: os campos obrigatórios cuja falta é quebra de regra. */
export const CAMPOS_OBRIGATORIOS = ["area", "status"] as const;
export type CampoObrigatorio = (typeof CAMPOS_OBRIGATORIOS)[number];

/**
 * RN-08: onde a quebra apareceu. `extrato`: a linha do dia veio em branco, e a CRP manteve o valor (vazio nunca
 * apaga). `crp`: o campo continua em branco na CRP depois da atualização.
 */
export const ORIGENS_DE_QUEBRA = ["extrato", "crp"] as const;
export type OrigemDeQuebra = (typeof ORIGENS_DE_QUEBRA)[number];

/** RN-07: o estágio que, no hub e na Central, manda um protocolo do acompanhamento para devoluções. */
export const ESTAGIO_DEVOLVIDO = "DEVOLVIDO";

/** RN-06: os estágios que o motor grava ao mandar um protocolo para o arquivo. */
export const ESTAGIOS_DO_ARQUIVO = {
  estornoAoParceiro: "ESTORNO AO PARCEIRO",
  dossieEnviado: "DOSSIÊ ENVIADO",
  finalizado: "FINALIZADO",
} as const;

/**
 * RN-12: o catálogo de estágios que cada equipe registra no acompanhamento, na ordem da tela. O `DEVOLVIDO` é o único
 * que o motor lê (RN-07). Os outros dizem em que pé está a pendência, e o motor não os interpreta.
 */
export const ESTAGIOS_DAS_EQUIPES = {
  hub: [
    "EM ANÁLISE",
    "CONTATO COM PARCEIRO",
    "AGUARDANDO DOCUMENTO",
    "AGUARDANDO RETORNO",
    "REENTREGA AGENDADA",
    ESTAGIO_DEVOLVIDO,
  ],
  central: [
    "EM ANÁLISE",
    "AGUARDANDO DOCUMENTO",
    "AGUARDANDO RETORNO",
    "COBRANÇA AO HUB",
    "AJUSTE NO ERP",
    ESTAGIO_DEVOLVIDO,
  ],
} as const satisfies Record<Equipe, readonly string[]>;

/** RN-12: os estágios que só o motor escreve, por equipe: os do arquivo (RN-06). */
export const ESTAGIOS_DO_MOTOR = {
  hub: [ESTAGIOS_DO_ARQUIVO.estornoAoParceiro, ESTAGIOS_DO_ARQUIVO.dossieEnviado],
  central: [ESTAGIOS_DO_ARQUIVO.finalizado],
} as const satisfies Record<Equipe, readonly string[]>;

/** Todo valor que o campo de estágio de cada equipe aceita: o `CHECK` de `crp.protocolos`. */
export const ESTAGIOS = {
  hub: [...ESTAGIOS_DAS_EQUIPES.hub, ...ESTAGIOS_DO_MOTOR.hub],
  central: [...ESTAGIOS_DAS_EQUIPES.central, ...ESTAGIOS_DO_MOTOR.central],
} as const satisfies Record<Equipe, readonly string[]>;

/**
 * RN-12: os estágios que a equipe pode registrar num protocolo, pelo destino dele. Só no acompanhamento: no arquivo
 * o estágio é o que o motor gravou (RN-06), e na devolução a pendência já saiu da CRP (RN-07). Lista vazia quer dizer
 * que o estágio não se edita ali; o estágio vazio (`null`) a equipe sempre pode deixar no acompanhamento.
 */
export function estagiosQueAEquipeRegistra(equipe: Equipe, destino: Destino): readonly string[] {
  return destino === "acompanhamento" ? ESTAGIOS_DAS_EQUIPES[equipe] : [];
}

/** ADR-0004, item 1: as ações do demo público com limite de taxa por IP. */
export const ACOES_LIMITADAS = ["simulacao", "edicao", "download"] as const;
export type AcaoLimitada = (typeof ACOES_LIMITADAS)[number];

/**
 * #129: o defeito que o visitante injeta na simulação, para ver a trava da seção 4 recusar o extrato. `nenhum` é o
 * extrato da última gravação como veio; `extrato_filtrado` é uma amostra dele, abaixo do mínimo de linhas;
 * `extrato_velho` é o extrato do dia gravado antes, com o nome do arquivo de hoje.
 */
export const DEFEITOS_DA_SIMULACAO = ["nenhum", "extrato_filtrado", "extrato_velho"] as const;
export type DefeitoDaSimulacao = (typeof DEFEITOS_DA_SIMULACAO)[number];
