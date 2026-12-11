/**
 * `npm run avaliar:matching -- --sementes 200`
 *
 * Mede a resolução de entidades (RN-11) contra o gerador nas sementes 1…N: o resumo de cada medida candidata e a
 * curva de precisão × revocação da medida do motor, em Markdown, para o README e o ADR-0005.
 */
import { parseArgs } from "node:util";
import { LIMIAR_PARECIDO, MEDIDA_DO_MATCHING } from "../parecidos.ts";
import { avaliarMatching } from "./avaliacao-matching.ts";

const { values } = parseArgs({
  options: { sementes: { type: "string", default: "200" } },
  strict: true,
});
const n = Number(values.sementes);
if (!Number.isInteger(n) || n < 1) {
  console.error(`--sementes precisa ser um inteiro positivo, veio "${values.sementes}"`);
  process.exit(1);
}

const inicio = performance.now();
const resultado = avaliarMatching(Array.from({ length: n }, (_, i) => i + 1));
const fmt = (x: number) => x.toFixed(3).replace(".", ",");

const [primeira] = resultado;
console.log(
  `Sementes 1 a ${n}: ${primeira?.positivos ?? 0} parecidos e ${primeira?.negativos ?? 0} outros parceiros de fora.\n`,
);
console.log("| Medida | Melhor limiar | Precisão | Revocação | F1 |");
console.log("| --- | --- | --- | --- | --- |");
for (const { medida, melhor } of resultado) {
  console.log(
    `| ${medida} | ${fmt(melhor.limiar)} | ${fmt(melhor.precisao)} | ${fmt(melhor.revocacao)} | ${fmt(melhor.f1)} |`,
  );
}

const escolhida = resultado.find((r) => r.medida === MEDIDA_DO_MATCHING);
if (escolhida) {
  console.log(`\nCurva de ${MEDIDA_DO_MATCHING} (o motor usa ${fmt(LIMIAR_PARECIDO)}):\n`);
  console.log(
    "| Limiar | Avisos certos | Avisos a mais | Parecidos perdidos | Precisão | Revocação | F1 |",
  );
  console.log("| --- | --- | --- | --- | --- | --- | --- |");
  for (const p of escolhida.curva) {
    console.log(
      `| ${fmt(p.limiar)} | ${p.verdadeirosPositivos} | ${p.falsosPositivos} | ${p.falsosNegativos} | ${fmt(p.precisao)} | ${fmt(p.revocacao)} | ${fmt(p.f1)} |`,
    );
  }
}
console.log(`\n(${Math.round((performance.now() - inicio) / 1000)} s)`);
