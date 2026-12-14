import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inject } from "vitest";
import { diaUtilAnterior } from "./calendario.ts";
import type { Repasse } from "./erp.ts";
import { existe } from "./existe.ts";
import type { Legado } from "./implantacao.ts";
import { gerarMundo, type Mundo } from "./mundo.ts";
import { criarSimulacao, type DiaSimulado } from "./simulacao.ts";

/**
 * A simulação da semente 42 a partir de 05/01/2026, que vários arquivos de teste usam como mundo de referência.
 *
 * Aquecer o ERP leva ~5 s, e cada dia simulado mais ~0,4 s. Em vez de cada arquivo repetir isso, o `globalSetup`
 * da suíte (`testing.global.ts`) gera a simulação uma vez por rodada e a grava numa pasta temporária; cada teste lê
 * só os dias de que precisa. Sem a pasta (modo watch, ou um arquivo rodado fora da suíte), o teste calcula a
 * simulação na hora: o resultado é o mesmo, só mais lento. O `simulacao.test.ts` confere que o que vem da pasta é
 * igual ao que o gerador produz.
 */

export const SEMENTE_DE_REFERENCIA = 42;
export const INICIO_DE_REFERENCIA = "2026-01-05";
/** Dias guardados na pasta: o teste que pede mais do que isso calcula a simulação na hora. */
export const DIAS_EM_CACHE = 10;

declare module "vitest" {
  export interface ProvidedContext {
    /** A pasta com a simulação de referência, ou `null` quando cada teste deve calculá-la. */
    simulacaoDeReferencia: string | null;
  }
}

export interface SimulacaoDeReferencia {
  mundo: Mundo;
  /** Os protocolos da carga inicial, como `Simulacao.cargaInicial`. */
  cargaInicial: string[];
  /** O legado da implantação: os repasses da carga inicial no dia útil anterior ao primeiro extrato. */
  legado: Legado;
  /** O código do parceiro de cada protocolo que passou pelo ERP nos dias pedidos. Não muda com o tempo. */
  parceiroDe: ReadonlyMap<string, string>;
  dias: DiaSimulado[];
}

interface Inicio {
  cargaInicial: string[];
  carga: Repasse[];
}

interface DiaGravado {
  dia: DiaSimulado;
  /** Protocolos que entraram no ERP neste dia, com o parceiro. */
  parceiros: [string, string][];
}

/** Simula `dias` dias da referência e entrega cada parte ao `guardar`, na ordem. */
function simular(
  dias: number,
  guardar: { inicio(i: Inicio): void; dia(d: DiaGravado): void },
): Mundo {
  const mundo = gerarMundo(SEMENTE_DE_REFERENCIA);
  const sim = criarSimulacao(mundo, INICIO_DE_REFERENCIA);
  const carga = sim.cargaInicial.map((p) =>
    structuredClone(existe(sim.erp.repasses.get(p), `repasse ${p}`)),
  );
  guardar.inicio({ cargaInicial: [...sim.cargaInicial], carga });
  const vistos = new Set<string>();
  for (const r of sim.erp.repasses.values()) vistos.add(r.protocolo);
  const iniciais: [string, string][] = [...sim.erp.repasses.values()].map((r) => [
    r.protocolo,
    r.parceiro,
  ]);
  for (let i = 0; i < dias; i++) {
    const dia = sim.avancar();
    const parceiros: [string, string][] = i === 0 ? iniciais : [];
    for (const r of sim.erp.repasses.values()) {
      if (vistos.has(r.protocolo)) continue;
      vistos.add(r.protocolo);
      parceiros.push([r.protocolo, r.parceiro]);
    }
    guardar.dia({ dia, parceiros });
  }
  return mundo;
}

const arquivoDoDia = (i: number) => `dia-${String(i + 1).padStart(2, "0")}.json`;

/** Grava a simulação de referência na pasta (usado pelo `globalSetup`). */
export function gravarSimulacaoDeReferencia(pasta: string): void {
  mkdirSync(pasta, { recursive: true });
  let i = 0;
  simular(DIAS_EM_CACHE, {
    inicio: (inicio) => writeFileSync(join(pasta, "inicio.json"), JSON.stringify(inicio)),
    dia: (d) => writeFileSync(join(pasta, arquivoDoDia(i++)), JSON.stringify(d)),
  });
}

function ler<T>(pasta: string, arquivo: string): T {
  return JSON.parse(readFileSync(join(pasta, arquivo), "utf8")) as T;
}

/**
 * Os primeiros `dias` dias da simulação de referência, com a carga inicial e o mundo. Lê da pasta da suíte quando
 * ela existe e tem os dias; senão, calcula.
 */
export function simulacaoDeReferencia(dias: number): SimulacaoDeReferencia {
  const pasta = inject("simulacaoDeReferencia") ?? null;
  let inicio: Inicio | undefined;
  const gravados: DiaGravado[] = [];
  let mundo: Mundo;
  if (pasta !== null && dias <= DIAS_EM_CACHE) {
    mundo = gerarMundo(SEMENTE_DE_REFERENCIA);
    inicio = ler<Inicio>(pasta, "inicio.json");
    for (let i = 0; i < dias; i++) gravados.push(ler<DiaGravado>(pasta, arquivoDoDia(i)));
  } else {
    mundo = simular(dias, { inicio: (i) => (inicio = i), dia: (d) => gravados.push(d) });
  }
  const { cargaInicial, carga } = existe(inicio, "início da simulação de referência");
  return {
    mundo,
    cargaInicial,
    legado: { mundo, dia: diaUtilAnterior(INICIO_DE_REFERENCIA), carga },
    parceiroDe: new Map(gravados.flatMap((d) => d.parceiros)),
    dias: gravados.map((d) => d.dia),
  };
}
