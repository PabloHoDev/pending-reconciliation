/**
 * `npm run avaliar:anomalias -- --sementes 20 --dias 120`
 *
 * Mede a detecção de anomalias de volume (ADR-0007) contra os picos de novos do gerador nas sementes 1…N, com
 * `--dias` dias úteis cada, e imprime a curva de precisão × revocação por limiar em Markdown. Depois, o demo sem operador:
 * no limite do motor, ninguém confirma nada, e a tabela diz se a recusa fica com o dia do pico (#248).
 */
import { parseArgs } from "node:util";
import { PARAMETROS_ANOMALIA } from "../anomalias.ts";
import { avaliarAnomalias, avaliarSemConfirmacao } from "./avaliacao-anomalias.ts";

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
const sementes = Array.from({ length: n }, (_, i) => i + 1);
const r = avaliarAnomalias(sementes, dias);
const s = avaliarSemConfirmacao(sementes, dias);
const fmt = (x: number) => x.toFixed(3).replace(".", ",");

console.log(
  `Sementes 1 a ${n}, ${dias} dias úteis cada: ${r.dias} dias gravados com histórico suficiente, ${r.picos} com pico de novos.\n`,
);
console.log(`O motor usa |z| > ${fmt(PARAMETROS_ANOMALIA.limite)}.\n`);
console.log("| Limiar | Picos achados | Alarmes falsos | Picos perdidos | Precisão | Revocação |");
console.log("| --- | --- | --- | --- | --- | --- |");
for (const p of r.curva) {
  console.log(
    `| ${fmt(p.limiar)} | ${p.verdadeirosPositivos} | ${p.falsosPositivos} | ${p.falsosNegativos} | ${fmt(p.precisao)} | ${fmt(p.revocacao)} |`,
  );
}
console.log(
  `\nSem ninguém confirmar (#248), no limite do motor: ${s.dias} dias com histórico suficiente, ${s.picos} com pico de novos.\n`,
);
console.log(
  "| Picos recusados | Dias comuns recusados logo depois de uma recusa | Outros alarmes falsos |",
);
console.log("| --- | --- | --- |");
console.log(`| ${s.picosRecusados} | ${s.recusasEmCascata} | ${s.alarmesFalsos} |`);
console.log(`\n(${Math.round((performance.now() - inicio) / 1000)} s)`);
