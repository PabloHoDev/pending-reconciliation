/**
 * `npm run synth -- --start 2026-01-05 --days 60 --seed 42`
 *
 * Gera o mundo Orvalia e simula o ERP no período: os extratos (CSV) e os gabaritos (JSON) vão para
 * `data/raw/synth/` (fora do Git) e o estado do ERP vai para o schema `erp` do banco do ambiente, aberto por
 * `abrirBanco()` (ADR-0002).
 *
 * `npm run synth -- --advance` avança o ERP gravado um dia útil (#52): lê a semente e o dia de `erp.calendario`,
 * por isso não aceita `--start`, `--days` nem `--seed`. Sai com 2 quando o banco não tem de onde avançar.
 *
 * `npm run synth -- --exportar [--out pasta]` escreve o último extrato entregue (`erp.extrato_entregue`) em
 * `pasta/extratos/` e imprime o caminho, para o motor gravar o dia numa rodada que não foi a do avanço (#139). Sai com
 * 2 quando o ERP ainda não entregou extrato.
 *
 * `npm run synth -- --confirmacao-simulada --date AAAA-MM-DD` imprime a confirmação do operador simulado (#249) quando
 * o dia tem um pico de novos plantado pelo gerador, e nada quando não tem: o agendamento grava o dia recusado pelo
 * volume com ela. Lê só a semente e o dia do ERP gravado (`erp.calendario`), como `orv_synth`.
 */
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { abrirBanco } from "@orvalia/db/client";
import { AvancoRecusado, avancarSynth, exportarExtratoEntregue } from "../avanco.ts";
import { confirmacaoDoOperadorSimulado } from "../operador.ts";
import { executarSynth } from "../executar.ts";

const SAIDA_PADRAO = fileURLToPath(new URL("../../../../data/raw/synth", import.meta.url));

const { values } = parseArgs({
  options: {
    start: { type: "string" },
    days: { type: "string" },
    seed: { type: "string" },
    out: { type: "string", default: SAIDA_PADRAO },
    advance: { type: "boolean", default: false },
    exportar: { type: "boolean", default: false },
    "confirmacao-simulada": { type: "boolean", default: false },
    date: { type: "string" },
  },
  strict: true,
});

if (values["confirmacao-simulada"]) {
  const dia = values.date ?? "";
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(dia) ||
    values.advance ||
    values.exportar ||
    values.start !== undefined ||
    values.days !== undefined ||
    values.seed !== undefined
  ) {
    console.error("--confirmacao-simulada só lê o gabarito: use só --date AAAA-MM-DD.");
    process.exit(2);
  }
  const conexao = await abrirBanco();
  try {
    // Só a confirmação na saída padrão, para o workflow a passar ao motor; vazia, nada a confirmar.
    const confirmacao = await confirmacaoDoOperadorSimulado(conexao.db, dia);
    if (confirmacao !== null) console.log(confirmacao);
  } finally {
    await conexao.fechar();
  }
  process.exit();
}

if (values.date !== undefined) {
  console.error("--date só vale com --confirmacao-simulada.");
  process.exit(2);
}

if (values.exportar) {
  if (
    values.advance ||
    values.start !== undefined ||
    values.days !== undefined ||
    values.seed !== undefined
  ) {
    console.error("--exportar só lê o banco: use, no máximo, --out.");
    process.exit(2);
  }
  const conexao = await abrirBanco();
  try {
    const r = await exportarExtratoEntregue(conexao.db, values.out);
    // Só o caminho na saída padrão, para o workflow o passar ao motor.
    console.error(`Extrato de ${r.dia} exportado.`);
    console.log(r.caminho);
  } catch (e) {
    if (!(e instanceof AvancoRecusado)) throw e;
    console.error(e.message);
    process.exitCode = 2;
  } finally {
    await conexao.fechar();
  }
  process.exit();
}

if (values.advance) {
  if (values.start !== undefined || values.days !== undefined || values.seed !== undefined) {
    console.error("--advance lê a semente e o dia do banco: não use --start, --days nem --seed.");
    process.exit(2);
  }
  const conexao = await abrirBanco();
  try {
    const inicio = performance.now();
    const r = await avancarSynth(conexao.db, values.out, (m) => console.log(m));
    const segundos = ((performance.now() - inicio) / 1000).toFixed(1);
    console.log(
      [
        "",
        `${r.dia}: ${r.arquivo}, ${r.linhas} linhas${r.trava ? ` (${r.trava})` : ""}. Novos: ${r.novos}.`,
        `ERP gravado no banco: ${r.repassesNoErp} repasses. Saída em ${values.out}. ${segundos} s.`,
      ].join("\n"),
    );
  } catch (e) {
    if (!(e instanceof AvancoRecusado)) throw e;
    console.error(e.message);
    process.exitCode = 2;
  } finally {
    await conexao.fechar();
  }
  process.exit();
}

const opcoes = {
  inicio: values.start ?? "2026-01-05",
  dias: Number(values.days ?? "60"),
  semente: Number(values.seed ?? "42"),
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
