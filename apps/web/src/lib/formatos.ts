/**
 * Formatação única de números, datas e valores da aplicação (telas.md, seção 5): sempre pt-BR, e as datas de
 * negócio sem fuso.
 *
 * Um dia de negócio (`AAAA-MM-DD`) é uma data de calendário, não um instante: passar por `new Date()` o leria como
 * meia-noite UTC, e no Brasil ele viraria o dia anterior. Por isso `formatarData` só reordena os campos. Instantes
 * (início de uma execução, hora de uma alteração) são mostrados no fuso de `FUSO`.
 */

export const LOCALIDADE = "pt-BR";
export const FUSO = "America/Sao_Paulo";

const inteiro = new Intl.NumberFormat(LOCALIDADE, { maximumFractionDigits: 0 });
const moeda = new Intl.NumberFormat(LOCALIDADE, { style: "currency", currency: "BRL" });
const dataHora = new Intl.DateTimeFormat(LOCALIDADE, {
  timeZone: FUSO,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const SEM_VALOR = "—";
const DIA_DE_NEGOCIO = /^(\d{4})-(\d{2})-(\d{2})$/;

function ausente(valor: unknown): valor is null | undefined {
  return (
    valor === null || valor === undefined || (typeof valor === "number" && !Number.isFinite(valor))
  );
}

/** `12345` → `12.345`; com `casas`, fixa as casas decimais (`1234,50`). */
export function formatarNumero(valor: number | null | undefined, casas = 0): string {
  if (ausente(valor)) return SEM_VALOR;
  if (casas === 0) return inteiro.format(valor);
  return new Intl.NumberFormat(LOCALIDADE, {
    minimumFractionDigits: casas,
    maximumFractionDigits: casas,
  }).format(valor);
}

/** Recebe a fração (`0.873`) e devolve `87,3 %`. */
export function formatarPercentual(fracao: number | null | undefined, casas = 1): string {
  if (ausente(fracao)) return SEM_VALOR;
  return `${formatarNumero(fracao * 100, casas)} %`;
}

/** Valores em R$. Recebe reais (o extrato traz o valor com duas casas), não centavos. */
export function formatarMoeda(valor: number | null | undefined): string {
  if (ausente(valor)) return SEM_VALOR;
  return moeda.format(valor);
}

/** Dia de negócio `2026-01-05` → `05/01/2026`, sem passar por fuso. */
export function formatarData(dia: string | null | undefined): string {
  if (ausente(dia) || dia === "") return SEM_VALOR;
  const partes = DIA_DE_NEGOCIO.exec(dia);
  if (!partes) throw new Error(`Dia de negócio fora do formato AAAA-MM-DD: ${dia}`);
  const [, ano, mes, diaDoMes] = partes;
  return `${diaDoMes}/${mes}/${ano}`;
}

/** Instante → `05/01/2026, 18:30`, no fuso de `FUSO`. */
export function formatarDataHora(instante: Date | string | null | undefined): string {
  if (ausente(instante)) return SEM_VALOR;
  const data = typeof instante === "string" ? new Date(instante) : instante;
  if (Number.isNaN(data.getTime())) throw new Error(`Instante inválido: ${String(instante)}`);
  return dataHora.format(data);
}

/** Duração de uma etapa: `850 ms`, `12,4 s`, `2 min 05 s`. */
export function formatarDuracao(ms: number | null | undefined): string {
  if (ausente(ms)) return SEM_VALOR;
  if (ms < 1000) return `${formatarNumero(ms)} ms`;
  if (ms < 60_000) return `${formatarNumero(ms / 1000, 1)} s`;
  const segundos = Math.round(ms / 1000);
  const minutos = Math.floor(segundos / 60);
  return `${minutos} min ${String(segundos % 60).padStart(2, "0")} s`;
}

/** Concordância simples: `1 protocolo`, `2 protocolos`, `0 protocolos`. */
export function contar(quantidade: number, singular: string, plural = `${singular}s`): string {
  return `${formatarNumero(quantidade)} ${quantidade === 1 ? singular : plural}`;
}
