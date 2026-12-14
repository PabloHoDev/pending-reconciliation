/**
 * `npm run equipes -- --date AAAA-MM-DD`
 *
 * As equipes trabalham o acompanhamento no dia: grava as edições na CRP como `orv_web` (só os campos das equipes,
 * RN-09) e escreve o gabarito da RN-07 para a gravação seguinte em `data/raw/synth/equipes/EQP_AAAAMMDD.json`. A
 * semente vem do `erp.calendario` gravado pelo `npm run synth`. Abre o banco por `abrirBanco()` (ADR-0002).
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { schema } from "@orvalia/db";
import { abrirBanco } from "@orvalia/db/client";
import { editarCrp } from "../equipes.ts";

const SAIDA_PADRAO = fileURLToPath(new URL("../../../../data/raw/synth", import.meta.url));

const { values } = parseArgs({
  options: {
    date: { type: "string" },
    out: { type: "string", default: SAIDA_PADRAO },
  },
  strict: true,
});

const dia = values.date ?? "";
if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) {
  console.error("--date é obrigatório, no formato AAAA-MM-DD");
  process.exit(1);
}

const conexao = await abrirBanco();
try {
  const [calendario] = await conexao.db.select().from(schema.calendario);
  if (!calendario) {
    console.error("O schema erp está vazio: rode `npm run synth` e `npm run implantar` antes.");
    process.exitCode = 1;
  } else {
    const gabarito = await editarCrp(conexao.db, dia, calendario.semente);
    const pasta = join(values.out, "equipes");
    await mkdir(pasta, { recursive: true });
    const arquivo = join(pasta, `EQP_${dia.replaceAll("-", "")}.json`);
    await writeFile(arquivo, `${JSON.stringify(gabarito, null, 2)}\n`);
    console.log(
      [
        `Equipes em ${dia}: ${gabarito.editados} protocolos editados.`,
        `RN-07 na próxima gravação: ${gabarito.paraDevolucao.length} para devoluções e ` +
          `${gabarito.devolucaoParcial.length} com DEVOLVIDO em um estágio só.`,
        `Gabarito em ${arquivo}.`,
      ].join("\n"),
    );
  }
} finally {
  await conexao.fechar();
}
