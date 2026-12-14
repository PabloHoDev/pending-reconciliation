import type { Area, Status } from "@orvalia/db";
import type { LinhaTipada } from "./extrato.ts";

/**
 * Como nasce um protocolo novo (RN-01, "Como nasce a linha"). É puro: recebe a linha que passou pelo funil e o
 * cadastro do parceiro, e devolve o que vai para `crp.protocolos`. Os campos do extrato entram como vieram; região,
 * praça e analistas vêm sempre do cadastro, nunca do extrato.
 */

/** O que o cadastro diz de um parceiro da carteira. */
export interface CadastroDoParceiro {
  id: number;
  regiao: string;
  cidadeHub: string;
  /** As cidades das filiais da região do parceiro. */
  cidadesDaRegiao: readonly string[];
  analistaHub: string;
  analistaCentral: string;
  /** RN-01: o analista da Central só pode ser da equipe ativa. */
  analistaCentralAtivo: boolean;
}

export interface ProtocoloNovo {
  protocolo: string;
  destino: "acompanhamento";
  base: "2026";
  regiao: string;
  praca: string;
  parceiroId: number;
  area: Area;
  status: Status;
  /** `numeric(14,2)` como texto, sem passar por ponto flutuante. */
  valor: string;
  dataDeposito: string;
  dataEntrada: string | null;
  dataInicio: string;
  analistaHub: string;
  analistaCentral: string;
}

/** O motor para: o cadastro não permite fazer o protocolo nascer como a regra manda. */
export class CadastroInvalido extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = "CadastroInvalido";
  }
}

/**
 * RN-01: numa região com uma filial só, a praça é a cidade dela; nas outras, a cidade do hub seguida de "E OUTRAS".
 * A implantação usa a mesma regra (`pracaDoParceiro`, no gerador).
 */
export function pracaDoCadastro(
  cadastro: Pick<CadastroDoParceiro, "cidadeHub" | "cidadesDaRegiao">,
): string {
  const [unica, ...outras] = cadastro.cidadesDaRegiao;
  if (unica !== undefined && outras.length === 0) return unica;
  return `${cadastro.cidadeHub} E OUTRAS`;
}

/** `81240` centavos → `"812.40"`. */
export function centavosParaNumeric(centavos: number): string {
  const abs = Math.abs(centavos);
  return `${centavos < 0 ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/**
 * Faz nascer o protocolo de uma linha `novo` do funil. `dia` é o dia de negócio, que vira a `data_inicio` quando a
 * `DATA_ENTRADA` não é legível. Estágios, observações e `data_conclusao` começam em branco; `fase` é do banco.
 */
export function nascer(
  linha: LinhaTipada,
  cadastro: CadastroDoParceiro,
  dia: string,
): ProtocoloNovo {
  const { protocolo, area, status, valorCentavos, dataDeposito } = linha;
  if (
    protocolo === null ||
    area === null ||
    status === null ||
    valorCentavos === null ||
    dataDeposito === null
  ) {
    throw new Error(
      `A linha ${linha.linha} não passou pelo funil como novo: falta um campo obrigatório`,
    );
  }
  if (!cadastro.analistaCentralAtivo) {
    throw new CadastroInvalido(
      `O analista da Central "${cadastro.analistaCentral}" do parceiro de ${protocolo} não está na equipe ativa`,
    );
  }
  return {
    protocolo,
    destino: "acompanhamento",
    base: "2026",
    regiao: cadastro.regiao,
    praca: pracaDoCadastro(cadastro),
    parceiroId: cadastro.id,
    area,
    status,
    valor: centavosParaNumeric(valorCentavos),
    dataDeposito,
    dataEntrada: linha.dataEntrada,
    dataInicio: linha.dataEntrada ?? dia,
    analistaHub: cadastro.analistaHub,
    analistaCentral: cadastro.analistaCentral,
  };
}
