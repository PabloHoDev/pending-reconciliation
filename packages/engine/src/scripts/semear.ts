/**
 * `npm run seed -- --start 2026-01-05 --days 60 --seed 42`
 *
 * O seed do demo (#91): num banco vazio, implanta a CRP e grava os dias úteis do período, com as equipes simuladas
 * editando entre um dia e outro, e no fim grava o ERP e mede o tamanho do banco (`semeadura.ts`). Abre o banco por
 * `abrirBanco()` (ADR-0002). Sai com 0 (semeado), 2 (banco não vazio) ou 1 (erro).
 */
import { parseArgs } from "node:util";
import { abrirBanco } from "@orvalia/db/client";
import { semear, SemeaduraRecusada } from "./semeadura.ts";

/** O limite de armazenamento do plano gratuito da Neon (ADR-0002), para comparar. */
const ORCAMENTO_BYTES = 0.5 * 1024 ** 3;

const { values } = parseArgs({
  options: {
    start: { type: "string", default: "2026-01-05" },
    days: { type: "string", default: "60" },
    seed: { type: "string", default: "42" },
  },
  strict: true,
});

const mb = (bytes: number) => `${(bytes / 1024 ** 2).toFixed(1).replace(".", ",")} MB`;

const conexao = await abrirBanco();
try {
  const inicio = performance.now();
  const r = await semear(
    conexao.db,
    { inicio: values.start, dias: Number(values.days), semente: Number(values.seed) },
    (m) => console.log(m),
  );
  const minutos = ((performance.now() - inicio) / 60_000).toFixed(1).replace(".", ",");
  console.log(
    [
      "",
      `Período: ${r.primeiroDia} a ${r.ultimoDia}. ${r.gravados} dias gravados e ${r.recusados.length} recusados pelas travas (${r.recusados.map((x) => x.dia).join(", ") || "nenhum"}). Volume fora do normal, gravado com a confirmação: ${r.confirmados.join(", ") || "nenhum"}.`,
      `Devoluções no período (RN-07): ${r.devolucoes}. ${minutos} min.`,
      "",
      `Tamanho do banco: ${mb(r.total)} (${((r.total / ORCAMENTO_BYTES) * 100).toFixed(0)} % de 0,5 GB), depois do VACUUM FULL; antes, ${mb(r.totalAntesDoVacuum)}.`,
      "",
      "| Schema | Tamanho |",
      "| --- | ---: |",
      ...r.schemas.map((s) => `| \`${s.tabela}\` | ${mb(s.bytes)} |`),
      "",
      "| Maiores tabelas | Tamanho |",
      "| --- | ---: |",
      ...r.tabelas.map((t) => `| \`${t.tabela}\` | ${mb(t.bytes)} |`),
    ].join("\n"),
  );
} catch (e) {
  if (!(e instanceof SemeaduraRecusada)) throw e;
  console.error(e.message);
  process.exitCode = 2;
} finally {
  await conexao.fechar();
}
