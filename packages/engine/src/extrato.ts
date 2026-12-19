import type { Area, Status } from "@orvalia/db";
import {
  CAMPOS_DO_CONTRATO,
  dataBrParaIso,
  tiparCampos,
  type CampoDoContrato,
  type Problema,
} from "./contrato.ts";
import { CsvInvalido, lerCsvComLinhas, type LeituraCsv } from "./csv.ts";
import { normalizarNome } from "@orvalia/db";

/**
 * Colunas que o motor exige no cabeçalho. As outras (ruído do ERP) são ignoradas, e a ordem não importa: o motor
 * acha cada coluna pelo nome.
 */
export const COLUNAS_OBRIGATORIAS = [...CAMPOS_DO_CONTRATO, "DATA_EXTRATO"] as const;

/** Uma linha do extrato depois do contrato: o que vai para `staging.extrato`, com os problemas da linha. */
export interface LinhaTipada {
  /** Linha de dados no arquivo, contando de 1 (o cabeçalho não conta). */
  linha: number;
  protocolo: string | null;
  /** O nome como veio, para os avisos mostrarem o que estava no arquivo. */
  parceiro: string | null;
  parceiroNormalizado: string | null;
  area: Area | null;
  status: Status | null;
  valorCentavos: number | null;
  dataDeposito: string | null;
  dataEntrada: string | null;
  problemas: Problema[];
}

export interface ExtratoLido {
  /** O dia de negócio do arquivo (`DATA_EXTRATO`), que a trava compara com o dia da execução. */
  dataExtrato: string;
  linhas: LinhaTipada[];
  /** Quantas linhas têm cada problema. */
  problemas: Partial<Record<Problema, number>>;
}

/** O arquivo não serve para nada: o motor para antes do funil, com a mensagem dizendo por quê. */
export class ExtratoInvalido extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = "ExtratoInvalido";
  }
}

/**
 * Lê o extrato inteiro (raw → staging). Falhas do arquivo (cabeçalho sem coluna obrigatória, linha com número
 * errado de campos, mais de um dia de negócio) param a leitura. Falhas de uma linha viram problemas dela.
 */
export function lerExtrato(texto: string): ExtratoLido {
  const lidos = lerRegistros(texto);
  return tiparExtrato(lidos.registros, lidos.linhas);
}

/**
 * Só o CSV: cabeçalho e campos como texto, o que vai para o `raw`, com a linha física de cada registro e quantas
 * linhas em branco foram ignoradas. Um CSV quebrado vira `ExtratoInvalido`.
 */
export function lerRegistros(texto: string): LeituraCsv {
  try {
    return lerCsvComLinhas(texto);
  } catch (e) {
    if (e instanceof CsvInvalido) throw new ExtratoInvalido(e.message);
    throw e;
  }
}

/**
 * Aplica o contrato aos registros já lidos do CSV (raw → staging). `linhasFisicas` diz em que linha do arquivo cada
 * registro começa, para a mensagem apontar o que se vê no editor; sem ela, conta uma linha por registro.
 */
export function tiparExtrato(
  registros: readonly (readonly string[])[],
  linhasFisicas: readonly number[] = registros.map((_, i) => i + 1),
): ExtratoLido {
  const [cabecalho, ...dados] = registros;
  if (!cabecalho || dados.length === 0) throw new ExtratoInvalido("Extrato vazio");

  const posicao = new Map(cabecalho.map((coluna, i) => [coluna.trim(), i]));
  const faltando = COLUNAS_OBRIGATORIAS.filter((c) => !posicao.has(c));
  if (faltando.length > 0) {
    throw new ExtratoInvalido(`Faltam colunas no cabeçalho: ${faltando.join(", ")}`);
  }
  const indice = (coluna: string) => posicao.get(coluna) as number;
  const indices = CAMPOS_DO_CONTRATO.map((c) => [c, indice(c)] as const);
  const iDataExtrato = indice("DATA_EXTRATO");

  const datasDoExtrato = new Set<string>();
  const vistos = new Set<string>();
  const contagem: Partial<Record<Problema, number>> = {};
  const linhas = dados.map((campos, i): LinhaTipada => {
    if (campos.length !== cabecalho.length) {
      throw new ExtratoInvalido(
        `A linha ${linhasFisicas[i + 1] ?? i + 2} do arquivo tem ${campos.length} campos; o cabeçalho tem ${cabecalho.length}`,
      );
    }
    datasDoExtrato.add(campos[iDataExtrato] ?? "");
    const brutos = Object.fromEntries(indices.map(([c, j]) => [c, campos[j] ?? ""])) as Record<
      CampoDoContrato,
      string
    >;
    const { valores, problemas } = tiparCampos(brutos);
    // RN-01, item 6: a primeira ocorrência segue; as outras são repetidas.
    if (valores.PROTOCOLO !== null) {
      if (vistos.has(valores.PROTOCOLO)) problemas.push("repetido");
      else vistos.add(valores.PROTOCOLO);
    }
    for (const p of problemas) contagem[p] = (contagem[p] ?? 0) + 1;
    return {
      linha: i + 1,
      protocolo: valores.PROTOCOLO,
      parceiro: valores.PARCEIRO,
      parceiroNormalizado: valores.PARCEIRO === null ? null : normalizarNome(valores.PARCEIRO),
      area: valores.AREA,
      status: valores.STATUS,
      valorCentavos: valores.VALOR,
      dataDeposito: valores.DATA_DEPOSITO,
      dataEntrada: valores.DATA_ENTRADA,
      problemas,
    };
  });

  if (datasDoExtrato.size !== 1) {
    throw new ExtratoInvalido(`O extrato mistura ${datasDoExtrato.size} valores de DATA_EXTRATO`);
  }
  const [textoDaData = ""] = datasDoExtrato;
  const dataExtrato = dataBrParaIso(textoDaData);
  if (dataExtrato === null) throw new ExtratoInvalido(`DATA_EXTRATO inválida: "${textoDaData}"`);
  return { dataExtrato, linhas, problemas: contagem };
}
