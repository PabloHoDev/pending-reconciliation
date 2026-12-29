/**
 * Gerador sintético do mundo Orvalia (docs/negocio-orvalia.md, seção 6).
 *
 * Não importa o motor (`@orvalia/engine`) de propósito: o gabarito precisa ser independente do
 * código que ele avalia.
 */
export { criarAleatorio, type Aleatorio } from "./aleatorio.ts";
export {
  AvancoRecusado,
  avancarSynth,
  exportarExtratoEntregue,
  type ExtratoExportado,
  type ResumoAvanco,
} from "./avanco.ts";
export { proximoDiaUtil, ehDiaUtil } from "./calendario.ts";
export { CONFIRMACAO_DO_OPERADOR_SIMULADO, confirmacaoDoOperadorSimulado } from "./operador.ts";
export { ehConcluido, type Estado } from "./ciclo.ts";
export {
  avancarDia,
  fatorDoDia,
  iniciarErp,
  PARAMETROS_ERP,
  retomarErp,
  type Erp,
  type EventosDoDia,
  type Repasse,
} from "./erp.ts";
export {
  anomaliaDoDia,
  defeitoDoDia,
  PARAMETROS_DEFEITOS,
  type AnomaliaDeVolume,
  type DefeitoAplicado,
  type DefeitoDeLinha,
  type DefeitoDoDia,
} from "./defeitos.ts";
export {
  decidirEdicoes,
  destinoDaEquipe,
  DEVOLVIDO,
  editarCrp,
  EdicaoEmConflito,
  PAPEL_DAS_EQUIPES,
  PARAMETROS_EQUIPES,
  type DestinoDaEquipe,
  type Edicao,
  type GabaritoDasEquipes,
  type ProtocoloDaEquipe,
} from "./equipes.ts";
export { COLUNAS_EXR, nomeDoArquivo, type ColunaExr, type LinhaExr } from "./extrato.ts";
export {
  ANO_DA_BASE_ATUAL,
  RESULTADOS_DO_FUNIL,
  type Gabarito,
  type ResultadoDoFunil,
} from "./gabarito.ts";
export {
  baseDoDeposito,
  estagiosDoArquivo,
  implantarCrp,
  ImplantacaoRecusada,
  PAPEL_DA_IMPLANTACAO,
  pracaDoParceiro,
  reconstruirLegado,
  type Legado,
  type ResumoImplantacao,
} from "./implantacao.ts";
export { LIMITE_DE_DIAS, validarOpcoes, type OpcoesSynth } from "./executar.ts";
export {
  gravarErp,
  PAPEL_DO_SYNTH,
  type EstadoParaGravar,
  type ExtratoEntregue,
} from "./gravacao.ts";
export { chaveDeNome } from "./nomes.ts";
export {
  criarSimulacao,
  retomarSimulacao,
  type DiaSimulado,
  type EstadoDaSimulacao,
  type ExtratoAnterior,
  type Simulacao,
} from "./simulacao.ts";
export {
  gerarMundo,
  PARAMETROS_MUNDO,
  REGIOES,
  type Filial,
  type MembroEquipe,
  type Mundo,
  type Parceiro,
  type ParceiroCarteira,
  type ParceiroFora,
  type Regiao,
} from "./mundo.ts";
