/**
 * `npm run synth -- --start 2026-01-05 --days 60 --seed 42`
 *
 * Gera o mundo Orvalia e simula o ERP no período: os extratos (CSV) e os gabaritos (JSON) vão para
 * `data/raw/synth/` (fora do Git) e o estado do ERP vai para o schema `erp` do banco do ambiente, aberto por
 * `abrirBanco()` (ADR-0002).
 */
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { abrirBanco } from "@orvalia/db/client";
import { executarSynth } from "../executar.ts";

const SAIDA_PADRAO = fileURLToPath(new URL("../../../../data/raw/synth", import.meta.url));

const { values } = parseArgs({
  options: {
    start: { type: "string", default: "2026-01-05" },
    days: { type: "string", default: "60" },
    seed: { type: "string", default: "42" },
    out: { type: "string", default: SAIDA_PADRAO },
  },
  strict: true,
});

const opcoes = {
  inicio: values.start,
  dias: Number(values.days),
  semente: Number(values.seed),
  saida: values.out,
};

const conexao = await abrirBanco();
try {
  const inicio = performance.now();
  const resumo = await executarSynth(opcoes, conexao.db, (m) => console.log(m));
  const segundos = ((performance.now() - inicio) / 1000).toFixed(1);
  console.log(
    [
      "",
      `Período: ${resumo.primeiroDia} a ${resumo.ultimoDia} (${resumo.extratos} extratos, ${(resumo.bytes / 1e6).toFixed(0)} MB)`,
      `Carga inicial da CRP: ${resumo.cargaInicial} protocolos. Novos no período: ${resumo.novos}.`,
      `Travas: ${resumo.travas.map((t) => `${t.dia} ${t.defeito}`).join(", ") || "nenhuma"}.`,
      `ERP gravado no banco: ${resumo.repassesNoErp} repasses. Saída em ${opcoes.saida}. ${segundos} s.`,
    ].join("\n"),
  );
} finally {
  await conexao.fechar();
}
