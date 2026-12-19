import type { AnomaliaDeVolume, DefeitoAplicado, DefeitoDoDia } from "./defeitos.ts";
import type { LinhaComVerdade } from "./extrato.ts";
import type { Mundo } from "./mundo.ts";

/**
 * O gabarito do funil de protocolo novo (RN-01): o que o motor deveria fazer com cada linha do extrato do dia.
 *
 * É calculado pela verdade do gerador (o código do parceiro de cada linha), não pelo nome digitado. Por isso serve
 * de régua para o motor, que só vê o nome. Também não importa o motor: se os dois concordam, é porque as regras
 * estão certas nos dois lugares, não porque um copiou o outro.
 */

/** A base que recebe protocolos novos (RN-02). A de 2024-2025 só é atualizada. */
export const ANO_DA_BASE_ATUAL = 2026;
const AREAS_DO_FUNIL = new Set([
  "TRIAGEM_FINANCEIRA",
  "APOIO_RELACIONAMENTO",
  "RELACIONAMENTO_PARCEIRO",
]);
const STATUS_DO_FUNIL = new Set(["ABERTO", "RECUSADO"]);

/**
 * O destino de cada linha no funil, na ordem em que os filtros são aplicados (RN-01). Uma linha recebe o primeiro
 * motivo que a barra; `novo` é a que passa por todos.
 */
export const RESULTADOS_DO_FUNIL = [
  "parceiro_fora_da_carteira",
  "area_fora_do_funil",
  "status_fora_do_funil",
  "data_deposito_invalida",
  "backlog",
  "ano_sem_base",
  "ja_acompanhado",
  "repetido",
  "valor_ilegivel",
  "novo",
] as const;

export type ResultadoDoFunil = (typeof RESULTADOS_DO_FUNIL)[number];

export interface Gabarito {
  dia: string;
  arquivo: string;
  linhas: number;
  /** Defeito do arquivo inteiro: o motor precisa recusar o extrato antes de olhar as linhas (seção 4). */
  trava: DefeitoDoDia | null;
  /**
   * Anomalia de volume injetada no ERP hoje (seção 4): o motor deveria marcar o dia como fora do normal, se já tiver
   * histórico suficiente para comparar. Nunca cai num dia travado.
   */
  anomalia: AnomaliaDeVolume | null;
  /** Defeitos de linha aplicados hoje, com a linha do arquivo em que cada um caiu. */
  defeitos: DefeitoAplicado[];
  /** Quantas linhas terminam em cada resultado do funil. Tudo zero num dia travado. */
  funil: Record<ResultadoDoFunil, number>;
  /** Protocolos que o motor deveria criar hoje, na ordem do extrato. */
  novos: string[];
  avisos: {
    /** RN-11: linhas de um parceiro de fora, parecido com um da carteira, que a CRP ainda não conhece. */
    parceiroParecido: { protocolo: string; parceiro: string }[];
    /** RN-01, item 4: protocolos da carteira com depósito num ano futuro, que ainda não tem base. */
    anoSemBase: string[];
  };
}

export interface ContextoDoGabarito {
  carteira: ReadonlySet<string>;
  /** Parceiros de fora parecidos com a carteira e desconhecidos da CRP: geram o aviso da RN-11. */
  parecidosSemAviso: ReadonlySet<string>;
  /** Protocolos que já estão em algum destino da CRP (RN-01, item 5). */
  conhecidos: ReadonlySet<string>;
}

export function criarContexto(mundo: Mundo, conhecidos: ReadonlySet<string>): ContextoDoGabarito {
  return {
    carteira: new Set(mundo.carteira.map((p) => p.codigo)),
    parecidosSemAviso: new Set(
      mundo.fora.filter((p) => p.parecidoCom !== null && !p.conhecidoPelaCrp).map((p) => p.codigo),
    ),
    conhecidos,
  };
}

export function funilVazio(): Record<ResultadoDoFunil, number> {
  return Object.fromEntries(RESULTADOS_DO_FUNIL.map((r) => [r, 0])) as Record<
    ResultadoDoFunil,
    number
  >;
}

/** Ano de uma data `dd/mm/aaaa` válida, ou `null` se a data não existe ou está em outro formato. */
export function anoDaData(texto: string): number | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(texto);
  if (!m) return null;
  const [, dia, mes, ano] = m.map(Number) as [number, number, number, number];
  const data = new Date(Date.UTC(ano, mes - 1, dia));
  const valida =
    data.getUTCFullYear() === ano && data.getUTCMonth() === mes - 1 && data.getUTCDate() === dia;
  return valida ? ano : null;
}

/**
 * Valor no formato do ERP (`1.234,56`, com milhar opcional e sempre dois decimais) e que cabe em `numeric(14,2)`, até
 * 999.999.999.999,99 (RN-08, #100). Fora disso o protocolo não pode nascer.
 */
export function valorLegivel(texto: string): boolean {
  if (!/^-?(\d{1,3}(\.\d{3})+|\d+),\d{2}$/.test(texto)) return false;
  const inteiros = (texto.replace("-", "").split(",")[0] ?? "")
    .replaceAll(".", "")
    .replace(/^0+/, "");
  return inteiros.length <= 12;
}

/** Classifica uma linha no funil (RN-01). `jaNovos` são os protocolos que já entraram neste mesmo extrato. */
export function classificar(
  { linha, parceiro }: LinhaComVerdade,
  contexto: ContextoDoGabarito,
  jaNovos: ReadonlySet<string>,
): ResultadoDoFunil {
  if (!contexto.carteira.has(parceiro)) return "parceiro_fora_da_carteira";
  if (!AREAS_DO_FUNIL.has(linha.AREA)) return "area_fora_do_funil";
  if (!STATUS_DO_FUNIL.has(linha.STATUS)) return "status_fora_do_funil";
  const ano = anoDaData(linha.DATA_DEPOSITO);
  if (ano === null) return "data_deposito_invalida";
  if (ano < ANO_DA_BASE_ATUAL) return "backlog";
  if (ano > ANO_DA_BASE_ATUAL) return "ano_sem_base";
  if (contexto.conhecidos.has(linha.PROTOCOLO)) return "ja_acompanhado";
  if (jaNovos.has(linha.PROTOCOLO)) return "repetido";
  if (!valorLegivel(linha.VALOR)) return "valor_ilegivel";
  return "novo";
}

/** Monta o gabarito de um extrato que o motor deve aceitar. */
export function avaliarExtrato(
  dia: string,
  arquivo: string,
  linhas: readonly LinhaComVerdade[],
  defeitos: readonly Omit<DefeitoAplicado, "linha">[],
  contexto: ContextoDoGabarito,
): Gabarito {
  const funil = funilVazio();
  const novos: string[] = [];
  const jaNovos = new Set<string>();
  const parceiroParecido: Gabarito["avisos"]["parceiroParecido"] = [];
  const anoSemBase: string[] = [];
  const posicoes = new Map<string, number[]>();

  linhas.forEach((l, i) => {
    const resultado = classificar(l, contexto, jaNovos);
    funil[resultado]++;
    if (resultado === "novo") {
      novos.push(l.linha.PROTOCOLO);
      jaNovos.add(l.linha.PROTOCOLO);
    }
    if (resultado === "ano_sem_base") anoSemBase.push(l.linha.PROTOCOLO);
    if (contexto.parecidosSemAviso.has(l.parceiro)) {
      parceiroParecido.push({ protocolo: l.linha.PROTOCOLO, parceiro: l.linha.PARCEIRO });
    }
    const lista = posicoes.get(l.linha.PROTOCOLO);
    if (lista) lista.push(i + 1);
    else posicoes.set(l.linha.PROTOCOLO, [i + 1]);
  });

  // A linha de cada defeito: a cópia, para o repetido; a própria linha, para os outros.
  const comLinha = defeitos.map((d) => {
    const ondes = posicoes.get(d.protocolo) ?? [];
    const linha = d.defeito === "repetido" ? ondes[1] : ondes[0];
    if (linha === undefined) throw new Error(`Bug no gerador: defeito sem linha (${d.protocolo})`);
    return { linha, ...d };
  });
  comLinha.sort((x, y) => x.linha - y.linha);

  return {
    dia,
    arquivo,
    linhas: linhas.length,
    trava: null,
    anomalia: null,
    defeitos: comLinha,
    funil,
    novos,
    avisos: { parceiroParecido, anoSemBase },
  };
}
