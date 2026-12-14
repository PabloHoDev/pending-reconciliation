/**
 * `npm run medir:execucao -- --repeticoes 5`
 *
 * Mede o tempo de cada etapa da execução em gravação (`audit.execucoes.tempos_ms`) sobre o primeiro dia da semente 42,
 * cada repetição num PGlite novo em pasta temporária, com a CRP recém-implantada. Imprime a mediana, o mínimo e o
 * máximo de cada etapa em Markdown, para comparar antes e depois de uma otimização na mesma máquina (#61).
 *
 * Abre o banco por `abrirBanco()` (ADR-0002), só com a pasta temporária no ambiente: nunca alcança outro banco.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { abrirBanco } from "@orvalia/db/client";
import { criarSimulacao, gerarMundo, implantarCrp } from "@orvalia/synth";
import { gravar } from "../execucao.ts";

const { values } = parseArgs({
  options: { repeticoes: { type: "string", default: "5" } },
  strict: true,
});
const repeticoes = Number(values.repeticoes);
if (!Number.isInteger(repeticoes) || repeticoes < 1) {
  console.error(`--repeticoes precisa ser um inteiro positivo, veio "${values.repeticoes}"`);
  process.exit(1);
}

const mundo = gerarMundo(42);
const sim = criarSimulacao(mundo, "2026-01-05");
const carga = sim.cargaInicial.flatMap((p) => {
  const r = sim.erp.repasses.get(p);
  return r === undefined ? [] : [structuredClone(r)];
});
const dia = sim.avancar();

const medidas: Record<string, number>[] = [];
for (let i = 0; i < repeticoes; i++) {
  const pasta = mkdtempSync(join(tmpdir(), "orvalia-medida-"));
  const conexao = await abrirBanco({ PGLITE_DIR: pasta });
  try {
    await implantarCrp(conexao.db, { mundo, dia: "2026-01-02", carga });
    const r = await gravar(conexao.db, { dia: dia.dia, arquivo: dia.arquivo, texto: dia.csv });
    if (r.situacao !== "gravada")
      throw new Error(`a execução terminou ${r.situacao}: ${r.mensagem}`);
    const total = Object.values(r.temposMs).reduce((a, b) => a + b, 0);
    medidas.push({ ...r.temposMs, total });
    console.error(`repetição ${i + 1}/${repeticoes}: ${total} ms`);
  } finally {
    await conexao.fechar();
    rmSync(pasta, { recursive: true, force: true });
  }
}

const mediana = (xs: number[]) => {
  const o = [...xs].sort((a, b) => a - b);
  const m = Math.floor(o.length / 2);
  const meio = o[m] ?? 0;
  return o.length % 2 === 1 ? meio : Math.round(((o[m - 1] ?? 0) + meio) / 2);
};
const etapas = Object.keys(medidas[0] ?? {});
console.log(
  `Gravação do primeiro dia da semente 42 (${dia.dia}, ${dia.gabarito.linhas} linhas), ${repeticoes} repetições, em ms:\n`,
);
console.log("| Etapa | Mediana | Mínimo | Máximo |");
console.log("| --- | ---: | ---: | ---: |");
for (const etapa of etapas) {
  const xs = medidas.map((m) => m[etapa] ?? 0);
  console.log(`| ${etapa} | ${mediana(xs)} | ${Math.min(...xs)} | ${Math.max(...xs)} |`);
}
