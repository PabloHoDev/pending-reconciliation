import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { BancoDaCrp } from "@orvalia/db";
import { ehDiaUtil } from "./calendario.ts";
import { defeitoDoDia, type DefeitoDoDia } from "./defeitos.ts";
import type { Gabarito } from "./gabarito.ts";
import { gravarErp, type ExtratoEntregue } from "./gravacao.ts";
import { gerarMundo } from "./mundo.ts";
import { criarSimulacao } from "./simulacao.ts";

export interface OpcoesSynth {
  /** Primeiro dia de negócio (dia útil, `AAAA-MM-DD`). */
  inicio: string;
  /** Quantos dias úteis simular. */
  dias: number;
  semente: number;
  /** Pasta de saída: `extratos/`, `gabaritos/` e `carga-inicial.json` ficam dentro dela. */
  saida: string;
}

export interface ResumoSynth {
  primeiroDia: string;
  ultimoDia: string;
  extratos: number;
  bytes: number;
  repassesNoErp: number;
  cargaInicial: number;
  novos: number;
  travas: { dia: string; defeito: DefeitoDoDia }[];
}

export const LIMITE_DE_DIAS = 260;

/** Confere as opções antes de qualquer trabalho; a mensagem diz o que está errado. */
export function validarOpcoes(opcoes: OpcoesSynth): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(opcoes.inicio) || !ehDiaUtil(opcoes.inicio)) {
    throw new RangeError(
      `--start precisa ser um dia útil no formato AAAA-MM-DD, veio "${opcoes.inicio}"`,
    );
  }
  if (!Number.isInteger(opcoes.dias) || opcoes.dias < 1 || opcoes.dias > LIMITE_DE_DIAS) {
    throw new RangeError(
      `--days precisa ser um inteiro de 1 a ${LIMITE_DE_DIAS}, veio ${opcoes.dias}`,
    );
  }
  if (
    !Number.isSafeInteger(opcoes.semente) ||
    opcoes.semente < 0 ||
    opcoes.semente > 2_147_483_647
  ) {
    throw new RangeError(`--seed precisa ser um inteiro de 0 a 2147483647, veio ${opcoes.semente}`);
  }
}

/**
 * Gera o mundo e simula o período: grava cada extrato e cada gabarito em disco e, no fim, o estado do ERP no banco.
 * Os extratos e gabaritos de uma execução anterior na mesma pasta são apagados antes, para não misturar períodos.
 */
export async function executarSynth(
  opcoes: OpcoesSynth,
  db: BancoDaCrp,
  progresso: (mensagem: string) => void = () => {},
): Promise<ResumoSynth> {
  validarOpcoes(opcoes);
  const pastaExtratos = join(opcoes.saida, "extratos");
  const pastaGabaritos = join(opcoes.saida, "gabaritos");
  await rm(pastaExtratos, { recursive: true, force: true });
  await rm(pastaGabaritos, { recursive: true, force: true });
  await mkdir(pastaExtratos, { recursive: true });
  await mkdir(pastaGabaritos, { recursive: true });

  const mundo = gerarMundo(opcoes.semente);
  progresso("Aquecendo o ERP…");
  const simulacao = criarSimulacao(mundo, opcoes.inicio);
  await writeFile(
    join(opcoes.saida, "carga-inicial.json"),
    `${JSON.stringify({ semente: opcoes.semente, inicio: opcoes.inicio, protocolos: simulacao.cargaInicial }, null, 2)}\n`,
  );

  const gabaritos: Gabarito[] = [];
  let ultimoExtrato: ExtratoEntregue | null = null;
  let bytes = 0;
  for (let i = 0; i < opcoes.dias; i++) {
    const dia = simulacao.avancar();
    ultimoExtrato = { dia: dia.dia, arquivo: dia.arquivo, csv: dia.csv };
    await writeFile(join(pastaExtratos, dia.arquivo), dia.csv);
    await writeFile(
      join(pastaGabaritos, dia.arquivo.replace(/^EXR_/, "GAB_").replace(/\.csv$/, ".json")),
      `${JSON.stringify(dia.gabarito, null, 2)}\n`,
    );
    bytes += Buffer.byteLength(dia.csv);
    gabaritos.push(dia.gabarito);
    progresso(
      `${dia.dia}: ${dia.gabarito.linhas} linhas${dia.gabarito.trava ? ` (${dia.gabarito.trava})` : ""}`,
    );
  }

  const travas = gabaritos.flatMap((g) => {
    const defeito = defeitoDoDia(opcoes.semente, g.dia);
    return defeito ? [{ dia: g.dia, defeito }] : [];
  });
  progresso("Gravando o ERP no banco…");
  await gravarErp(db, {
    mundo,
    erp: simulacao.erp,
    inicio: opcoes.inicio,
    defeitos: travas,
    gabaritos,
    ultimoExtrato,
  });

  return {
    primeiroDia: gabaritos[0]?.dia ?? opcoes.inicio,
    ultimoDia: simulacao.erp.dia,
    extratos: gabaritos.length,
    bytes,
    repassesNoErp: simulacao.erp.repasses.size,
    cargaInicial: simulacao.cargaInicial.length,
    novos: gabaritos.reduce((s, g) => s + g.novos.length, 0),
    travas,
  };
}
