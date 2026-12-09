import { criarAleatorio } from "./aleatorio.ts";
import type { Erp, Repasse } from "./erp.ts";
import type { Mundo } from "./mundo.ts";

/**
 * As 27 colunas do Extrato de Repasses (EXR), na ordem do arquivo (docs/negocio-orvalia.md, seção 2). As oito
 * primeiras são as que o motor usa; o resto é ruído realista, que ele precisa ignorar.
 *
 * O extrato não traz o código do parceiro: a CRP reconhece a carteira pelo nome digitado (RN-01, RN-11), e é isso
 * que a resolução de entidades da Etapa 3 avalia. A `REGIAO_ENTREGA` é uma armadilha: a região do protocolo vem do
 * cadastro do parceiro, nunca do extrato (RN-01).
 */
export const COLUNAS_EXR = [
  "PROTOCOLO",
  "PARCEIRO",
  "AREA",
  "STATUS",
  "VALOR",
  "DATA_DEPOSITO",
  "DATA_ENTRADA",
  "DATA_EXTRATO",
  "ID_TRANSACAO",
  "FILIAL_ORIGEM",
  "REGIAO_ENTREGA",
  "CENTRO_CUSTO",
  "LOTE",
  "USUARIO_ERP",
  "TIPO_DOCUMENTO",
  "NUM_DOCUMENTO",
  "SERIE_DOCUMENTO",
  "NATUREZA_OPERACAO",
  "CONTA_CONTABIL",
  "COMPETENCIA",
  "MOEDA",
  "CANAL",
  "PRIORIDADE",
  "QTD_VOLUMES",
  "PESO_KG",
  "COD_RASTREIO_ANTIGO",
  "OBSERVACAO",
] as const;

export type ColunaExr = (typeof COLUNAS_EXR)[number];
export type LinhaExr = Record<ColunaExr, string>;

/** Uma linha do extrato e o código verdadeiro do parceiro, que fica só no gabarito (o arquivo não o traz). */
export interface LinhaComVerdade {
  linha: LinhaExr;
  parceiro: string;
}

/** `12345678` centavos → `123.456,78`, como o ERP exporta. */
export function formatarValor(centavos: number): string {
  if (!Number.isInteger(centavos))
    throw new RangeError(`Centavos precisam ser inteiros: ${centavos}`);
  const sinal = centavos < 0 ? "-" : "";
  const abs = Math.abs(centavos);
  const inteiros = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sinal}${inteiros},${String(abs % 100).padStart(2, "0")}`;
}

/** `2026-02-03` → `03/02/2026`. */
export function formatarData(iso: string): string {
  const [ano, mes, dia] = iso.split("-");
  return `${dia}/${mes}/${ano}`;
}

/** Nome do arquivo do dia: `EXR_20260203.csv`. */
export function nomeDoArquivo(dia: string): string {
  return `EXR_${dia.replaceAll("-", "")}.csv`;
}

const TIPOS_DOCUMENTO = ["CT-E", "CT-E", "CT-E", "NF-E", "RECIBO"] as const;
const NATUREZAS = ["FRETE", "FRETE", "FRETE", "REENTREGA", "ARMAZENAGEM", "COLETA"] as const;
const CANAIS = ["EDI", "EDI", "PORTAL", "MANUAL"] as const;
const OBSERVACOES = [
  "",
  "",
  "",
  "",
  "Aguardando comprovante",
  "Cliente ausente; reentrega agendada",
  'Parceiro informou "carga avariada"',
  "Conferir valor com o financeiro",
  "Reenvio de documento",
  "Lançamento ajustado manualmente",
] as const;

type Ruido = Omit<
  LinhaExr,
  | "PROTOCOLO"
  | "PARCEIRO"
  | "AREA"
  | "STATUS"
  | "VALOR"
  | "DATA_DEPOSITO"
  | "DATA_ENTRADA"
  | "DATA_EXTRATO"
>;

/**
 * Monta as linhas do extrato a partir do estado do ERP. O ruído de cada repasse sai da semente dele e fica num
 * cache, para ser igual em todos os dias e não custar sorteios a cada exportação.
 */
export function criarExportador(mundo: Mundo): (erp: Erp) => LinhaComVerdade[] {
  const cache = new Map<string, Ruido>();
  const filiais = mundo.filiais.map((f) => f.codigo);
  const regioes = mundo.regioes.map((r) => r.codigo);

  const ruidoDe = (r: Repasse): Ruido => {
    const guardado = cache.get(r.protocolo);
    if (guardado) return guardado;
    const a = criarAleatorio(r.sementeRuido, "ruido");
    const antigo = r.dataDeposito < "2026-01-01" && a.chance(0.6);
    const ruido: Ruido = {
      ID_TRANSACAO: a.inteiro(0, 0xffff_ffff).toString(16).toUpperCase().padStart(8, "0"),
      FILIAL_ORIGEM: a.escolher(filiais),
      REGIAO_ENTREGA: a.escolher(regioes),
      CENTRO_CUSTO: `CC-${a.inteiro(1000, 1099)}`,
      LOTE: `L${r.dataEntrada.replaceAll("-", "")}-${String(a.inteiro(1, 40)).padStart(2, "0")}`,
      USUARIO_ERP: `orv.u${a.inteiro(1000, 1999)}`,
      TIPO_DOCUMENTO: a.escolher(TIPOS_DOCUMENTO),
      NUM_DOCUMENTO: String(a.inteiro(1, 999_999)).padStart(6, "0"),
      SERIE_DOCUMENTO: String(a.inteiro(1, 9)),
      NATUREZA_OPERACAO: a.escolher(NATUREZAS),
      CONTA_CONTABIL: `3.1.02.0${a.inteiro(1, 9)}`,
      COMPETENCIA: `${r.dataEntrada.slice(5, 7)}/${r.dataEntrada.slice(0, 4)}`,
      MOEDA: "BRL",
      CANAL: a.escolher(CANAIS),
      PRIORIDADE: a.chance(0.1) ? "ALTA" : "NORMAL",
      QTD_VOLUMES: String(a.inteiro(1, 60)),
      PESO_KG: formatarValor(a.inteiro(50, 2_500_000)),
      COD_RASTREIO_ANTIGO: antigo ? `TRK${a.inteiro(10_000_000, 99_999_999)}` : "",
      OBSERVACAO: a.escolher(OBSERVACOES),
    };
    cache.set(r.protocolo, ruido);
    return ruido;
  };

  return (erp) => {
    const dataExtrato = formatarData(erp.dia);
    const linhas: LinhaComVerdade[] = [];
    for (const r of erp.repasses.values()) {
      const linha: LinhaExr = {
        PROTOCOLO: r.protocolo,
        PARCEIRO: r.nomeDigitado,
        AREA: r.area,
        STATUS: r.status,
        VALOR: formatarValor(r.valorCentavos),
        DATA_DEPOSITO: formatarData(r.dataDeposito),
        DATA_ENTRADA: formatarData(r.dataEntrada),
        DATA_EXTRATO: dataExtrato,
        ...ruidoDe(r),
      };
      linhas.push({ linha, parceiro: r.parceiro });
    }
    // Quem saiu do extrato não volta: o cache não precisa guardá-lo.
    if (cache.size > linhas.length * 2) {
      for (const protocolo of cache.keys())
        if (!erp.repasses.has(protocolo)) cache.delete(protocolo);
    }
    return linhas;
  };
}

function campoCsv(valor: string): string {
  return /[";\r\n]/.test(valor) ? `"${valor.replaceAll('"', '""')}"` : valor;
}

/**
 * CSV do jeito que o ERP exporta: separado por `;`, com cabeçalho, quebra de linha `\r\n` e aspas só onde precisa
 * (observação com `;` ou aspas).
 */
export function paraCsv(linhas: readonly LinhaComVerdade[]): string {
  const saida = [COLUNAS_EXR.join(";")];
  for (const { linha } of linhas) saida.push(COLUNAS_EXR.map((c) => campoCsv(linha[c])).join(";"));
  return `${saida.join("\r\n")}\r\n`;
}
