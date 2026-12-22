import { COLUNAS_DAS_EQUIPES, ORIGENS_DE_ALTERACAO, type OrigemDeAlteracao } from "@orvalia/db";
import { lerParametro, type ParametrosDaUrl } from "./paginacao.ts";

/**
 * O protocolo e a auditoria (#130): os filtros de `/auditoria`, lidos da URL, e os nomes que a tela mostra. A URL é
 * entrada de visitante: valor fora do esperado vira "sem filtro", nunca erro, e nada chega ao SQL sem passar por uma
 * lista fechada, por um formato conferido ou por parâmetro.
 */

/** O formato do protocolo no contrato do extrato (`RP-AAAA-NNNNNNN`). */
const FORMATO_DO_PROTOCOLO = /^RP-\d{4}-\d{7}$/;

/** O protocolo da URL, ou nada quando não tem o formato. Aceita minúsculas e espaços em volta. */
export function lerProtocolo(valor: string | undefined): string | undefined {
  const texto = valor?.trim().toUpperCase();
  return texto !== undefined && FORMATO_DO_PROTOCOLO.test(texto) ? texto : undefined;
}

/** O caminho da tela de um protocolo. */
export const enderecoDoProtocolo = (protocolo: string) =>
  `/protocolos/${encodeURIComponent(protocolo)}`;

/**
 * Os campos que entram em `audit.alteracoes`: os que o motor grava (RN-03 a RN-07) e os das equipes (RN-09). Os
 * estágios estão nos dois.
 */
export const CAMPOS_DO_MOTOR = [
  "area",
  "status",
  "data_conclusao",
  "destino",
  "estagio_hub",
  "estagio_central",
] as const;
export const CAMPOS_AUDITADOS: readonly string[] = [
  ...new Set([...CAMPOS_DO_MOTOR, ...COLUNAS_DAS_EQUIPES]),
];

export const NOMES_DOS_CAMPOS: Record<string, string> = {
  area: "Área",
  status: "Status",
  data_conclusao: "Data de conclusão",
  destino: "Destino",
  estagio_hub: "Estágio do hub",
  estagio_central: "Estágio da Central",
  analista_hub: "Analista do hub",
  analista_central: "Analista da Central",
  obs_hub: "Observação do hub",
  obs_central: "Observação da Central",
};

export const NOMES_DAS_ORIGENS: Record<OrigemDeAlteracao, string> = {
  motor: "Motor",
  usuario: "Equipe",
};

export const NOMES_DOS_DESTINOS: Record<string, string> = {
  acompanhamento: "Acompanhamento",
  arquivo: "Arquivo",
  devolucao: "Devolução",
};

export interface FiltrosDaAuditoria {
  protocolo?: string;
  campo?: string;
  origem?: OrigemDeAlteracao;
  /** Dia de `AAAA-MM-DD`, no fuso de Brasília, de quando a alteração entrou na trilha. */
  de?: string;
  ate?: string;
}

export const CHAVES_DOS_FILTROS = ["protocolo", "campo", "origem", "de", "ate"] as const;

/** Uma data de calendário de verdade (`2026-02-30` não passa). */
export function lerDia(valor: string | undefined): string | undefined {
  if (valor === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return undefined;
  const data = new Date(`${valor}T00:00:00Z`);
  return !Number.isNaN(data.getTime()) && data.toISOString().slice(0, 10) === valor
    ? valor
    : undefined;
}

export function lerFiltrosDaAuditoria(parametros: ParametrosDaUrl): FiltrosDaAuditoria {
  const filtros: FiltrosDaAuditoria = {};
  const protocolo = lerProtocolo(lerParametro(parametros, "protocolo"));
  if (protocolo !== undefined) filtros.protocolo = protocolo;
  const campo = CAMPOS_AUDITADOS.find((c) => c === lerParametro(parametros, "campo"));
  if (campo !== undefined) filtros.campo = campo;
  const origem = ORIGENS_DE_ALTERACAO.find((o) => o === lerParametro(parametros, "origem"));
  if (origem !== undefined) filtros.origem = origem;
  let de = lerDia(lerParametro(parametros, "de"));
  let ate = lerDia(lerParametro(parametros, "ate"));
  // Período invertido é engano de digitação: vale o mesmo intervalo.
  if (de !== undefined && ate !== undefined && de > ate) [de, ate] = [ate, de];
  if (de !== undefined) filtros.de = de;
  if (ate !== undefined) filtros.ate = ate;
  return filtros;
}

/** Os filtros como parâmetros da URL, para a paginação os preservar. */
export function filtrosDaAuditoriaNaUrl(filtros: FiltrosDaAuditoria): Record<string, string> {
  const url: Record<string, string> = {};
  for (const chave of CHAVES_DOS_FILTROS) {
    const valor = filtros[chave];
    if (valor !== undefined) url[chave] = valor;
  }
  return url;
}
