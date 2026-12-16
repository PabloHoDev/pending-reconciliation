import { criarAleatorio, type Aleatorio } from "./aleatorio.ts";
import { ehDiaUtil, proximoDiaUtil } from "./calendario.ts";
import { poisson } from "./distribuicoes.ts";
import { existe } from "./existe.ts";
import type { LinhaComVerdade } from "./extrato.ts";

/**
 * Defeitos de propósito (docs/negocio-orvalia.md, seção 6). Eles existem para o motor provar que os trata: cada
 * defeito aplicado vai para o gabarito com a linha em que caiu.
 *
 * Os defeitos de linha valem só para o extrato do dia, como um erro de exportação: no dia seguinte a linha volta
 * certa. Os defeitos do dia trocam o arquivo inteiro e precisam ser recusados pelas travas (seção 4).
 */
export const PARAMETROS_DEFEITOS = {
  /** Média de linhas com cada defeito, por extrato. */
  porDia: {
    repetido: 4,
    data_invalida: 3,
    valor_ilegivel: 2,
    area_em_branco: 2,
    status_em_branco: 2,
    ano_futuro: 0.5,
  },
  /**
   * Metade dos defeitos cai em linhas da carteira, de preferência nas que entraram no ERP no dia: são as candidatas
   * a protocolo novo, onde o defeito muda o que o motor faz.
   */
  fracaoNaCarteira: 0.5,
  /** O extrato filtrado traz só isto de linhas: abaixo do mínimo de 20 mil, a trava recusa. */
  linhasExtratoFiltrado: 3000,
  /** No dia do pico de novos, os repasses novos do ERP são multiplicados por este fator. */
  fatorPicoDeNovos: 3,
} as const;

export type DefeitoDeLinha = keyof typeof PARAMETROS_DEFEITOS.porDia;
export type DefeitoDoDia = "extrato_filtrado" | "extrato_velho";
export type AnomaliaDeVolume = "pico_de_novos";

export interface DefeitoAplicado {
  /** Linha de dados no arquivo, contando de 1 (o cabeçalho não conta). */
  linha: number;
  protocolo: string;
  defeito: DefeitoDeLinha;
}

const DATAS_INVALIDAS = ["31/02/2026", "2026-02-03", "00/00/0000", "", "3/2/26"] as const;
const VALORES_ILEGIVEIS = ["1.234,5,6", "#VALOR!", "", "12.34.56", "R$ 1.234,56"] as const;

/**
 * Os dias especiais de cada mês, todos dias úteis diferentes e nunca o primeiro dia útil do mês: os dois defeitos do
 * dia (um extrato filtrado e um extrato velho) e o pico de novos (anomalia de volume, Etapa 5). Dependem só da
 * semente e do mês, para o agendamento diário e uma simulação longa concordarem sobre os mesmos dias. O pico sai do
 * mesmo embaralhamento, depois dos defeitos: nunca cai num dia que o motor recusa, e os defeitos não mudaram.
 */
function diasEspeciaisDoMes(
  semente: number,
  mes: string,
): { filtrado: string | undefined; velho: string | undefined; picoDeNovos: string | undefined } {
  const uteis: string[] = [];
  let d = `${mes}-01`;
  if (!ehDiaUtil(d)) d = proximoDiaUtil(d);
  for (; d.startsWith(mes); d = proximoDiaUtil(d)) uteis.push(d);
  const a = criarAleatorio(semente, `defeitos/${mes}`);
  const [filtrado, velho, picoDeNovos] = a.embaralhar(uteis.slice(1));
  return { filtrado, velho, picoDeNovos };
}

export function defeitoDoDia(semente: number, dia: string): DefeitoDoDia | null {
  if (!ehDiaUtil(dia)) return null;
  const { filtrado, velho } = diasEspeciaisDoMes(semente, dia.slice(0, 7));
  if (dia === filtrado) return "extrato_filtrado";
  if (dia === velho) return "extrato_velho";
  return null;
}

/**
 * A anomalia de volume do dia, para o motor provar que a detecta (negocio-orvalia.md, seção 4): um dia por mês, o
 * ERP recebe `PARAMETROS_DEFEITOS.fatorPicoDeNovos` vezes os repasses novos de sempre.
 */
export function anomaliaDoDia(semente: number, dia: string): AnomaliaDeVolume | null {
  if (!ehDiaUtil(dia)) return null;
  return diasEspeciaisDoMes(semente, dia.slice(0, 7)).picoDeNovos === dia ? "pico_de_novos" : null;
}

/** O extrato filtrado: uma amostra das linhas, na ordem original. */
export function filtrarExtrato(
  a: Aleatorio,
  linhas: readonly LinhaComVerdade[],
): LinhaComVerdade[] {
  const quantas = Math.min(PARAMETROS_DEFEITOS.linhasExtratoFiltrado, linhas.length);
  const escolhidas = new Set(a.embaralhar(linhas.map((_, i) => i)).slice(0, quantas));
  return linhas.filter((_, i) => escolhidas.has(i));
}

/**
 * Aplica os defeitos de linha sobre uma cópia do extrato. Cada linha leva no máximo um defeito, para o gabarito
 * dizer sem ambiguidade o que aconteceu com ela.
 */
export function aplicarDefeitosDeLinha(
  a: Aleatorio,
  linhas: readonly LinhaComVerdade[],
  carteira: ReadonlySet<string>,
): { linhas: LinhaComVerdade[]; defeitos: Omit<DefeitoAplicado, "linha">[] } {
  const saida = linhas.map((l) => ({ linha: { ...l.linha }, parceiro: l.parceiro }));
  const daCarteira = saida.flatMap((l, i) => (carteira.has(l.parceiro) ? [i] : []));
  const deHoje = daCarteira.filter((i) => {
    const { DATA_ENTRADA, DATA_EXTRATO } = existe(saida[i], "linha do extrato").linha;
    return DATA_ENTRADA === DATA_EXTRATO;
  });
  const indicesCarteira = deHoje.length > 0 ? deHoje : daCarteira;
  const usados = new Set<number>();
  const defeitos: Omit<DefeitoAplicado, "linha">[] = [];
  const repetir: number[] = [];

  const sortearLinha = (): number | null => {
    for (let tentativa = 0; tentativa < 50; tentativa++) {
      const naCarteira =
        indicesCarteira.length > 0 && a.chance(PARAMETROS_DEFEITOS.fracaoNaCarteira);
      const i = naCarteira ? a.escolher(indicesCarteira) : a.inteiro(0, saida.length - 1);
      if (!usados.has(i)) {
        usados.add(i);
        return i;
      }
    }
    return null;
  };

  for (const [defeito, media] of Object.entries(PARAMETROS_DEFEITOS.porDia) as [
    DefeitoDeLinha,
    number,
  ][]) {
    const quantos = poisson(a, media);
    for (let k = 0; k < quantos; k++) {
      const i = sortearLinha();
      if (i === null) break;
      const alvo = existe(saida[i], "linha sorteada").linha;
      switch (defeito) {
        case "repetido":
          repetir.push(i);
          break;
        case "data_invalida":
          alvo.DATA_DEPOSITO = a.escolher(DATAS_INVALIDAS);
          break;
        case "valor_ilegivel":
          alvo.VALOR = a.escolher(VALORES_ILEGIVEIS);
          break;
        case "area_em_branco":
          alvo.AREA = "";
          break;
        case "status_em_branco":
          alvo.STATUS = "";
          break;
        case "ano_futuro":
          alvo.DATA_DEPOSITO = noAnoSeguinte(alvo.DATA_DEPOSITO, alvo.DATA_EXTRATO);
          break;
      }
      defeitos.push({ protocolo: alvo.PROTOCOLO, defeito });
    }
  }

  // A cópia entra logo depois da original ou mais adiante, como num extrato exportado duas vezes pela metade.
  for (const i of repetir.sort((x, y) => y - x)) {
    const original = existe(saida[i], "linha a repetir");
    const destino = a.chance(0.5) ? i + 1 : a.inteiro(i + 1, saida.length);
    saida.splice(destino, 0, { linha: { ...original.linha }, parceiro: original.parceiro });
  }
  return { linhas: saida, defeitos };
}

/**
 * O depósito passa para o ano seguinte ao do extrato, que ainda não tem base (RN-01, item 4): `03/02/2026` num
 * extrato de 2026 vira `03/02/2027`. 29 de fevereiro vira 28, para a data continuar válida.
 */
function noAnoSeguinte(deposito: string, dataExtrato: string): string {
  const [dia = "", mes = ""] = deposito.split("/");
  const ano = Number(dataExtrato.slice(6)) + 1;
  return `${dia === "29" && mes === "02" ? "28" : dia}/${mes}/${ano}`;
}
