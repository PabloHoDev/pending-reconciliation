/**
 * Motor de conciliação da CRP (ver docs/negocio-orvalia.md).
 *
 * A versão das regras vai para cada execução em `audit.execucoes`, para saber com qual
 * conjunto de regras um resultado foi produzido.
 */
export const VERSAO_REGRAS = "0.1.0";

export { dataBrParaIso, PROBLEMAS, valorBrParaCentavos, type Problema } from "./contrato.ts";
export { CsvInvalido, lerCsv } from "./csv.ts";
export {
  COLUNAS_OBRIGATORIAS,
  ExtratoInvalido,
  lerExtrato,
  type ExtratoLido,
  type LinhaTipada,
} from "./extrato.ts";
export { derivarFase } from "./fase.ts";
export {
  AREAS_DO_FUNIL,
  RESULTADOS_DO_FUNIL,
  STATUS_DO_FUNIL,
  aplicarFunil,
  classificarLinha,
  type ContextoDoFunil,
  type Funil,
  type LinhaNoFunil,
  type ResultadoDoFunil,
} from "./funil.ts";
export { normalizarNome } from "./normalizar.ts";
