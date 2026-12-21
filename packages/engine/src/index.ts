/**
 * Motor de conciliação da CRP (ver docs/negocio-orvalia.md): regras puras, que qualquer pacote pode importar.
 * A execução, que grava no banco e lê arquivos, fica em "@orvalia/engine/execucao".
 */
export { VERSAO_REGRAS } from "./versao.ts";

export { dataBrParaIso, PROBLEMAS, valorBrParaCentavos, type Problema } from "./contrato.ts";
export { CsvInvalido, lerCsv, lerCsvComLinhas, type LeituraCsv } from "./csv.ts";
export {
  COLUNAS_OBRIGATORIAS,
  ExtratoInvalido,
  lerExtrato,
  lerRegistros,
  tiparExtrato,
  type ExtratoLido,
  type LinhaTipada,
} from "./extrato.ts";
export {
  atualizarEstados,
  CAMPOS_DO_ESTADO,
  ESTAGIO_DEVOLVIDO,
  ESTAGIOS_DO_ARQUIVO,
  estagioHubDoArquivo,
  type AvisoDeReaberto,
  type AvisoDeRepetido,
  type CampoDoEstado,
  type EstadoDoProtocolo,
  type Mudanca,
  type QuebraDeRegra,
  type ResultadoDosEstados,
} from "./estados.ts";
export {
  avaliarVolume,
  diasUteisEntre,
  METRICAS_DE_VOLUME,
  PARAMETROS_ANOMALIA,
  type AvaliacaoDeVolume,
  type DiaDeVolume,
  type MetricaDeVolume,
  type VolumeAvaliado,
} from "./anomalias.ts";
export { derivarFase } from "./fase.ts";
export { PARAMETROS_PREVISAO, TOTAL } from "./previsao.ts";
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
