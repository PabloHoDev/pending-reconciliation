import type { Area, Status } from "@orvalia/db";
import { criarAleatorio, type Aleatorio } from "./aleatorio.ts";
import {
  diasUteisAteFimDoMes,
  diaUtilAnterior,
  ehDiaUtil,
  ehSegunda,
  proximoDiaUtil,
  somarDias,
} from "./calendario.ts";
import {
  ehConcluido,
  ESTADO_FINAL,
  ESTADOS_DE_REABERTURA,
  ESTADOS_INICIAIS,
  separar,
  TRANSICOES,
  type Estado,
} from "./ciclo.ts";
import { anomaliaDoDia, PARAMETROS_DEFEITOS } from "./defeitos.ts";
import { escolhaPonderada, logNormal, poisson } from "./distribuicoes.ts";
import { existe } from "./existe.ts";
import type { Mundo } from "./mundo.ts";
import { nomeDigitado } from "./nomes.ts";

/** Calibração do ERP diário (docs/negocio-orvalia.md, seção 6). */
export const PARAMETROS_ERP = {
  /** Média de repasses novos por dia útil, antes da sazonalidade. */
  novosPorDia: { carteira: 30, fora: 280 },
  /** Segunda-feira e os últimos dias úteis do mês recebem mais repasses. */
  sazonalidade: { segunda: 1.3, fimDoMes: 1.25, diasDeFimDoMes: 3 },
  /** Valor log-normal: mediana perto de R$ 800 e cauda longa. */
  valor: { mediana: 800, sigma: 0.9 },
  /** Fração dos nomes digitados de outro jeito no ERP (acento, `LTDA.`, espaço duplo). */
  nomeDigitadoDiferente: 0.05,
  /** Fração dos concluídos que reabrem (RN-05), e em quantos dias úteis isso acontece. */
  reabertura: { chance: 0.03, dias: { min: 1, max: 10 } },
  /** Repasses travados andam mais devagar: a chance de cada transição é multiplicada por este ritmo. */
  ritmoTravado: 0.1,
  /** Fração dos repasses novos que já nascem travados. */
  novosTravados: 0.03,
  /**
   * Estoque antigo e travado no começo do aquecimento, com depósito em 2024-2025 (RN-02): é ele que mantém a
   * base antiga viva quando o ano vira.
   */
  estoqueTravado: 6000,
  /** Dias úteis simulados antes do primeiro dia pedido, para o ERP começar cheio e já em regime. */
  diasDeAquecimento: 200,
  /** Dias úteis que um repasse fica no extrato depois do fim do ciclo. */
  diasNoExtratoAposFim: 20,
} as const;

export interface Repasse {
  /** `RP-<ano da entrada>-<7 dígitos>`. */
  protocolo: string;
  /** Código do parceiro no ERP (`P00001`…). */
  parceiro: string;
  /** O nome como aparece no extrato. Fica fixo desde a entrada do repasse. */
  nomeDigitado: string;
  area: Area;
  status: Status;
  /** Em centavos, para não acumular erro de ponto flutuante. */
  valorCentavos: number;
  /** Data ISO. O ano define a base (RN-02). */
  dataDeposito: string;
  /** Data ISO do dia útil em que o repasse entrou no ERP. */
  dataEntrada: string;
  travado: boolean;
  /** Semente do ruído do extrato (centro de custo, lote, usuário…), para ele ser estável dia após dia. */
  sementeRuido: number;
  /** Dia útil em que um concluído vai reabrir, se foi sorteado para isso (RN-05). */
  reabreEm: string | null;
  /** Dias úteis completos no fim do ciclo; ao chegar a `diasNoExtratoAposFim`, o repasse sai do extrato. */
  diasNoFim: number;
}

export interface EventosDoDia {
  dia: string;
  /** Protocolos que entraram no ERP hoje. */
  novos: string[];
  /** Protocolos que chegaram à conclusão hoje (RN-04), vindos de um estado não concluído. */
  concluidos: string[];
  /** Protocolos concluídos que voltaram para um estado em aberto hoje (RN-05). */
  reabertos: string[];
  /** Quantos repasses mudaram de área ou status hoje, contando os reabertos. */
  mudancas: number;
  /** Protocolos que saíram do extrato hoje, depois do fim do ciclo. */
  saidas: string[];
}

export interface Erp {
  /** Último dia útil simulado. */
  dia: string;
  /** Todos os repasses que aparecem no extrato, em ordem de entrada. */
  repasses: Map<string, Repasse>;
}

/**
 * Estado interno da simulação, fora do que o ERP mostra: sorteios, pesos dos parceiros e contadores de protocolo.
 * Fica num `WeakMap` para o `Erp` continuar um dado simples, fácil de exportar e de comparar.
 */
interface Motor {
  raiz: Aleatorio;
  mundo: Mundo;
  sortearCarteira: (a: Aleatorio) => string;
  sortearFora: (a: Aleatorio) => string;
  nomeOficial: Map<string, string>;
  proximoNumero: Map<string, number>;
  sortearInicial: (a: Aleatorio) => Estado;
  sortearReabertura: (a: Aleatorio) => Estado;
}

const motores = new WeakMap<Erp, Motor>();

/**
 * Monta o ERP no dia útil anterior a `inicio`, já em regime: o estoque antigo e travado e
 * `PARAMETROS_ERP.diasDeAquecimento` dias úteis de movimento. O primeiro extrato pedido sai do `avancarDia`
 * seguinte, que simula `inicio`.
 *
 * O ERP é mutável de propósito: são ~40 mil repasses por dia e copiar tudo a cada passo custaria mais que a
 * simulação. Quem quiser guardar um dia exporta o extrato antes de avançar.
 */
export function iniciarErp(mundo: Mundo, inicio: string): Erp {
  if (!ehDiaUtil(inicio)) throw new RangeError(`O primeiro dia precisa ser útil, veio ${inicio}`);
  let primeiroDia = inicio;
  for (let i = 0; i <= PARAMETROS_ERP.diasDeAquecimento; i++)
    primeiroDia = diaUtilAnterior(primeiroDia);

  const erp: Erp = { dia: primeiroDia, repasses: new Map() };
  const motor = criarMotor(mundo);
  motores.set(erp, motor);

  criarEstoqueTravado(erp, motor);
  while (proximoDiaUtil(erp.dia) !== inicio) avancarDia(erp);
  return erp;
}

/**
 * Retoma o ERP de um dia já simulado, a partir do estado gravado em `erp.repasses` (#52), sem refazer o
 * aquecimento. O `avancarDia` seguinte sorteia exatamente o que a simulação contínua sortearia, porque:
 *
 * - os pesos dos parceiros e as distribuições saem só da semente (`criarMotor`);
 * - os repasses voltam na ordem em que foram criados (dia de entrada e, no dia, o número do protocolo, que cresce a
 *   cada repasse do ano), e o `movimentar` gasta um sorteio por repasse, nessa ordem;
 * - o contador de protocolo de cada ano é o maior número daquele ano. O repasse mais novo do ano só sairia do ERP
 *   depois de `diasNoExtratoAposFim` dias úteis concluído, e o ERP recebe repasses novos todo dia útil.
 */
export function retomarErp(mundo: Mundo, dia: string, repasses: readonly Repasse[]): Erp {
  if (!ehDiaUtil(dia)) throw new RangeError(`O dia do ERP precisa ser útil, veio ${dia}`);
  const motor = criarMotor(mundo);
  const numeroDe = (r: Repasse) => {
    const m = /^RP-(\d{4})-(\d{7})$/.exec(r.protocolo);
    if (!m) throw new RangeError(`Protocolo fora do formato do ERP: ${r.protocolo}`);
    return { ano: m[1] as string, numero: Number(m[2]) };
  };
  const emOrdem = repasses
    .map((r) => ({ r, ...numeroDe(r) }))
    .sort((x, y) =>
      x.r.dataEntrada === y.r.dataEntrada
        ? x.numero - y.numero
        : x.r.dataEntrada < y.r.dataEntrada
          ? -1
          : 1,
    );
  const erp: Erp = { dia, repasses: new Map() };
  for (const { r, ano, numero } of emOrdem) {
    erp.repasses.set(r.protocolo, { ...r });
    if (numero > (motor.proximoNumero.get(ano) ?? 0)) motor.proximoNumero.set(ano, numero);
  }
  motores.set(erp, motor);
  return erp;
}

/** O que o ERP sorteia sem depender do dia: pesos dos parceiros e distribuições de estado. Sai só da semente. */
function criarMotor(mundo: Mundo): Motor {
  const raiz = criarAleatorio(mundo.semente, "erp");
  const pesos = raiz.derivar("pesos");
  const pesoDe = () => logNormal(pesos, 1, 1);
  const carteira = mundo.carteira.map((p) => p.codigo);
  const fora = mundo.fora.map((p) => p.codigo);
  return {
    raiz,
    mundo,
    sortearCarteira: escolhaPonderada(carteira, carteira.map(pesoDe)),
    sortearFora: escolhaPonderada(fora, fora.map(pesoDe)),
    nomeOficial: new Map([...mundo.carteira, ...mundo.fora].map((p) => [p.codigo, p.nome])),
    proximoNumero: new Map(),
    sortearInicial: escolhaPonderada(
      ESTADOS_INICIAIS.map(([e]) => e),
      ESTADOS_INICIAIS.map(([, p]) => p),
    ),
    sortearReabertura: escolhaPonderada(
      ESTADOS_DE_REABERTURA.map(([e]) => e),
      ESTADOS_DE_REABERTURA.map(([, p]) => p),
    ),
  };
}

/** Simula o próximo dia útil: movimenta os repasses, reabre os sorteados, tira os que acabaram e cria os novos. */
export function avancarDia(erp: Erp): EventosDoDia {
  const motor = existe(motores.get(erp), "motor do ERP (use iniciarErp)");
  const dia = proximoDiaUtil(erp.dia);
  const a = motor.raiz.derivar(`dia/${dia}`);
  const eventos: EventosDoDia = {
    dia,
    novos: [],
    concluidos: [],
    reabertos: [],
    mudancas: 0,
    saidas: [],
  };

  movimentar(erp, motor, a.derivar("ciclo"), dia, eventos);
  criarNovos(erp, motor, a.derivar("novos"), dia, eventos);
  erp.dia = dia;
  return eventos;
}

function movimentar(
  erp: Erp,
  motor: Motor,
  a: Aleatorio,
  dia: string,
  eventos: EventosDoDia,
): void {
  const limiteNoFim = PARAMETROS_ERP.diasNoExtratoAposFim;
  for (const r of erp.repasses.values()) {
    const sorteio = a.proximo();
    const atual: Estado = `${r.area}/${r.status}`;

    if (r.reabreEm !== null && r.reabreEm <= dia) {
      r.reabreEm = null;
      if (ehConcluido(atual)) {
        mudarPara(r, motor.sortearReabertura(a));
        eventos.reabertos.push(r.protocolo);
        eventos.mudancas++;
        continue;
      }
    }

    if (atual === ESTADO_FINAL) {
      if (++r.diasNoFim >= limiteNoFim) eventos.saidas.push(r.protocolo);
      continue;
    }

    const ritmo = r.travado ? PARAMETROS_ERP.ritmoTravado : 1;
    let acumulado = 0;
    for (const [destino, chance] of TRANSICOES[atual]) {
      acumulado += chance * ritmo;
      if (sorteio < acumulado) {
        mudarPara(r, destino);
        eventos.mudancas++;
        if (!ehConcluido(atual) && ehConcluido(destino)) {
          eventos.concluidos.push(r.protocolo);
          sortearReabertura(r, a, dia);
        }
        break;
      }
    }
  }
  for (const protocolo of eventos.saidas) erp.repasses.delete(protocolo);
}

/** Multiplicador da sazonalidade: segunda-feira e os últimos dias úteis do mês recebem mais repasses. */
export function fatorDoDia(dia: string): number {
  const { sazonalidade } = PARAMETROS_ERP;
  let fator = 1;
  if (ehSegunda(dia)) fator *= sazonalidade.segunda;
  if (diasUteisAteFimDoMes(dia) < sazonalidade.diasDeFimDoMes) fator *= sazonalidade.fimDoMes;
  return fator;
}

function criarNovos(
  erp: Erp,
  motor: Motor,
  a: Aleatorio,
  dia: string,
  eventos: EventosDoDia,
): void {
  const { novosPorDia } = PARAMETROS_ERP;
  // O pico de novos do mês (anomalia de volume) multiplica a chegada normal do dia, sazonalidade incluída.
  const pico = anomaliaDoDia(motor.mundo.semente, dia) === "pico_de_novos";
  const fator = fatorDoDia(dia) * (pico ? PARAMETROS_DEFEITOS.fatorPicoDeNovos : 1);

  const quantosCarteira = poisson(a.derivar("quantos-carteira"), novosPorDia.carteira * fator);
  const quantosFora = poisson(a.derivar("quantos-fora"), novosPorDia.fora * fator);
  const ac = a.derivar("carteira");
  const af = a.derivar("fora");
  for (let i = 0; i < quantosCarteira; i++) {
    eventos.novos.push(
      criarRepasse(erp, motor, ac, motor.sortearCarteira(ac), dia, null).protocolo,
    );
  }
  for (let i = 0; i < quantosFora; i++) {
    eventos.novos.push(criarRepasse(erp, motor, af, motor.sortearFora(af), dia, null).protocolo);
  }
}

/**
 * O estoque antigo: repasses com depósito em 2024-2025 que entraram antes do aquecimento e andam devagar. Um sexto
 * vem da carteira, para a CRP ter backlog (RN-02).
 */
function criarEstoqueTravado(erp: Erp, motor: Motor): void {
  const a = motor.raiz.derivar("estoque");
  const ultimaEntrada = erp.dia;
  const primeiraEntrada = "2024-01-15";
  const dias = contarDiasCorridos(primeiraEntrada, ultimaEntrada);
  const entradas = Array.from({ length: PARAMETROS_ERP.estoqueTravado }, () => {
    let entrada = somarDias(primeiraEntrada, a.inteiro(0, Math.max(0, dias)));
    while (!ehDiaUtil(entrada)) entrada = somarDias(entrada, 1);
    return entrada > ultimaEntrada ? ultimaEntrada : entrada;
  }).sort();
  for (const entrada of entradas) {
    const parceiro = a.chance(1 / 6) ? motor.sortearCarteira(a) : motor.sortearFora(a);
    const r = criarRepasse(erp, motor, a, parceiro, entrada, true);
    if (r.dataDeposito > "2025-12-31") r.dataDeposito = "2025-12-31";
  }
}

function criarRepasse(
  erp: Erp,
  motor: Motor,
  a: Aleatorio,
  parceiro: string,
  dia: string,
  travado: boolean | null,
): Repasse {
  const { valor, nomeDigitadoDiferente, novosTravados } = PARAMETROS_ERP;
  const ano = dia.slice(0, 4);
  // Os números andam de 1 a 3 por protocolo: buracos na numeração, como num ERP de verdade.
  const numero = (motor.proximoNumero.get(ano) ?? a.inteiro(100_000, 400_000)) + a.inteiro(1, 3);
  motor.proximoNumero.set(ano, numero);

  const oficial = existe(motor.nomeOficial.get(parceiro), `nome do parceiro ${parceiro}`);
  // O depósito vem antes da entrada no ERP: quase sempre dias antes, às vezes semanas.
  const atraso = Math.min(60, Math.floor(-Math.log(1 - a.proximo()) * 5));
  const r: Repasse = {
    protocolo: `RP-${ano}-${String(numero).padStart(7, "0")}`,
    parceiro,
    nomeDigitado: a.chance(nomeDigitadoDiferente) ? nomeDigitado(a, oficial) : oficial,
    ...separar(motor.sortearInicial(a)),
    valorCentavos: Math.max(100, Math.round(logNormal(a, valor.mediana, valor.sigma) * 100)),
    dataDeposito: somarDias(dia, -atraso),
    dataEntrada: dia,
    travado: travado ?? a.chance(novosTravados),
    sementeRuido: a.inteiro(0, 0xffff_ffff),
    reabreEm: null,
    diasNoFim: 0,
  };
  erp.repasses.set(r.protocolo, r);
  return r;
}

function sortearReabertura(r: Repasse, a: Aleatorio, dia: string): void {
  const { chance, dias } = PARAMETROS_ERP.reabertura;
  if (!a.chance(chance)) return;
  let quando = dia;
  for (let i = a.inteiro(dias.min, dias.max); i > 0; i--) quando = proximoDiaUtil(quando);
  r.reabreEm = quando;
}

function mudarPara(r: Repasse, estado: Estado): void {
  const { area, status } = separar(estado);
  r.area = area;
  r.status = status;
  r.diasNoFim = 0;
}

function contarDiasCorridos(de: string, ate: string): number {
  return Math.round((Date.parse(ate) - Date.parse(de)) / 86_400_000);
}
