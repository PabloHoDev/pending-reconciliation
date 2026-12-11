/**
 * Motor de conciliação da CRP (ver docs/negocio-orvalia.md): regras puras, que qualquer pacote pode importar.
 * A execução, que grava no banco e lê arquivos, fica em "@orvalia/engine/execucao".
 */
export { VERSAO_REGRAS } from "./versao.ts";

export { dataBrParaIso, PROBLEMAS, valorBrParaCentavos, type Problema } from "./contrato.ts";
export { CsvInvalido, lerCsv } from "./csv.ts";
export {
  COLUNAS_OBRIGATORIAS,
  ExtratoInvalido,
  lerExtrato,
  lerRegistros,
  tiparExtrato,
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
export { normalizarNome } from "@orvalia/db";
