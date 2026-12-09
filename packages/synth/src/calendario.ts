/**
 * Calendário fictício da Orvalia. O dia de negócio é uma data ISO (`2026-01-05`) e o motor roda em todo dia útil
 * (segunda a sexta). Feriados ficam de fora de propósito: o mundo não tem cidade real para ter feriado.
 *
 * As contas são feitas em UTC, para o fuso da máquina não mudar o dia.
 */
const DIA_MS = 86_400_000;

function paraData(iso: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) throw new RangeError(`Data inválida: "${iso}"`);
  const data = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(data.getTime()) || data.toISOString().slice(0, 10) !== iso) {
    throw new RangeError(`Data inválida: "${iso}"`);
  }
  return data;
}

const paraIso = (data: Date) => data.toISOString().slice(0, 10);

export function somarDias(iso: string, dias: number): string {
  return paraIso(new Date(paraData(iso).getTime() + dias * DIA_MS));
}

export function ehDiaUtil(iso: string): boolean {
  const semana = paraData(iso).getUTCDay();
  return semana !== 0 && semana !== 6;
}

export function ehSegunda(iso: string): boolean {
  return paraData(iso).getUTCDay() === 1;
}

/** O próximo dia útil depois de `iso`. */
export function proximoDiaUtil(iso: string): string {
  let dia = somarDias(iso, 1);
  while (!ehDiaUtil(dia)) dia = somarDias(dia, 1);
  return dia;
}

/** O dia útil anterior a `iso`. */
export function diaUtilAnterior(iso: string): string {
  let dia = somarDias(iso, -1);
  while (!ehDiaUtil(dia)) dia = somarDias(dia, -1);
  return dia;
}

/** Quantos dias úteis faltam até o fim do mês, sem contar `iso` (0 = último dia útil do mês). */
export function diasUteisAteFimDoMes(iso: string): number {
  let restantes = 0;
  for (
    let dia = proximoDiaUtil(iso);
    dia.slice(0, 7) === iso.slice(0, 7);
    dia = proximoDiaUtil(dia)
  ) {
    restantes++;
  }
  return restantes;
}
