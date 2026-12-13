/**
 * `npm run implantar`
 *
 * A implantação da CRP: a migração das planilhas antigas para o schema `crp`. Lê a semente e o primeiro dia do
 * `erp.calendario` gravado pelo `npm run synth`, reconstrói o legado pela semente e grava o cadastro e a carga
 * inicial como `orv_engine`. Abre o banco por `abrirBanco()` (ADR-0002).
 */
import { schema } from "@orvalia/db";
import { abrirBanco } from "@orvalia/db/client";
import { ImplantacaoRecusada, implantarCrp, reconstruirLegado } from "../implantacao.ts";
import { gerarMundo } from "../mundo.ts";

const conexao = await abrirBanco();
try {
  const [calendario] = await conexao.db.select().from(schema.calendario);
  if (!calendario) {
    console.error("O schema erp está vazio: rode `npm run synth` antes da implantação.");
    process.exitCode = 1;
  } else {
    const inicio = performance.now();
    console.log(`Reconstruindo o legado da semente ${calendario.semente}…`);
    const legado = reconstruirLegado(gerarMundo(calendario.semente), calendario.inicio);
    const r = await implantarCrp(conexao.db, legado);
    const segundos = ((performance.now() - inicio) / 1000).toFixed(1);
    console.log(
      [
        `CRP implantada em ${r.dia} (dia útil anterior ao primeiro extrato, ${calendario.inicio}).`,
        `Cadastro: ${r.regioes} regiões, ${r.filiais} filiais, ${r.equipe} analistas, ${r.carteira} parceiros na carteira e ${r.parceirosFora} de fora já conhecidos.`,
        `Carga inicial: ${r.acompanhamento} no acompanhamento e ${r.arquivo} no arquivo. ${segundos} s.`,
      ].join("\n"),
    );
  }
} catch (e) {
  if (!(e instanceof ImplantacaoRecusada)) throw e;
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await conexao.fechar();
}
