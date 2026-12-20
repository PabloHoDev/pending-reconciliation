/**
 * `npm run avaliar:previsao -- --sementes 20 --dias 120`
 *
 * Mede o erro de cada modelo de previsão de backlog (ADR-0010) sobre as séries do gerador nas sementes 1…N, com
 * `--dias` dias úteis cada, por backtest com origem móvel, e imprime em Markdown o erro por horizonte, do total e das
 * regiões, do melhor para o pior.
 */
import { parseArgs } from "node:util";
import { descreverModelo as nomeDoModelo, PARAMETROS_PREVISAO, type Modelo } from "../previsao.ts";
import { avaliarPrevisao, type ResultadoDoModelo } from "./avaliacao-previsao.ts";

const { values } = parseArgs({
  options: {
    sementes: { type: "string", default: "20" },
    dias: { type: "string", default: "120" },
  },
  strict: true,
});
const n = Number(values.sementes);
const dias = Number(values.dias);
if (!Number.isInteger(n) || n < 1 || !Number.isInteger(dias) || dias < 1) {
  console.error(`--sementes e --dias precisam ser inteiros positivos`);
  process.exit(1);
}

const inicio = performance.now();
const r = avaliarPrevisao(
  Array.from({ length: n }, (_, i) => i + 1),
  dias,
);
const HORIZONTES = [1, 5, 10];
const fmt = (x: number | null, casas = 1) =>
  x === null ? "—" : x.toFixed(casas).replace(".", ",");
const pct = (x: number | null) => (x === null ? "—" : `${fmt(x * 100, 2)} %`);
const media = (e: ResultadoDoModelo["total"]) =>
  HORIZONTES.reduce((s, h) => s + (e.mae[h - 1] ?? 0), 0) / HORIZONTES.length;
const mesmo = (a: Modelo, b: Modelo) => JSON.stringify(a) === JSON.stringify(b);

console.log(
  `Sementes 1 a ${n}, ${dias} dias úteis cada: ${r.pontos} dias gravados por série, backlog total médio de ${fmt(r.backlogMedio)} protocolos.\n`,
);
console.log(`O motor usa ${nomeDoModelo(PARAMETROS_PREVISAO.modelo)} (marcado com *).\n`);
for (const [titulo, chave] of [
  ["Backlog total", "total"],
  ["Backlog por região (todas as regiões juntas)", "regioes"],
] as const) {
  const ordenados = [...r.resultados].sort((a, b) => media(a[chave]) - media(b[chave]));
  const ingenuo = r.resultados.find((x) => x.modelo.tipo === "ingenuo");
  if (!ingenuo) throw new Error("A comparação precisa do ingênuo, a régua dos outros modelos");
  console.log(`### ${titulo}\n`);
  console.log(
    `| Modelo | ${HORIZONTES.map((h) => `MAE ${h}d`).join(" | ")} | ${HORIZONTES.map((h) => `MAPE ${h}d`).join(" | ")} | MAE médio ÷ ingênuo |`,
  );
  console.log(`| --- |${" --- |".repeat(HORIZONTES.length * 2 + 1)}`);
  for (const x of ordenados) {
    const e = x[chave];
    const marca = mesmo(x.modelo, PARAMETROS_PREVISAO.modelo) ? " *" : "";
    console.log(
      `| ${nomeDoModelo(x.modelo)}${marca} | ${HORIZONTES.map((h) => fmt(e.mae[h - 1] ?? null)).join(" | ")} | ${HORIZONTES.map((h) => pct(e.mape[h - 1] ?? null)).join(" | ")} | ${fmt(media(e) / media(ingenuo[chave]), 3)} |`,
    );
  }
  console.log("");
}
console.log(`(${Math.round((performance.now() - inicio) / 1000)} s)`);
