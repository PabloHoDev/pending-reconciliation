/**
 * `npm run painel`
 *
 * Refaz o refresh das views do painel, sem gravar dia nenhum, e fecha as gravações que estavam sem ele (RN-10, #104):
 * é o que o agendamento roda quando o motor sai com 3. Pode rodar a qualquer hora; sem pendência, só recalcula.
 * Sai com 0 (painel em dia) ou 1 (erro).
 */
import { abrirBanco } from "@orvalia/db/client";
import { mensagemDoErro } from "../erros.ts";
import { atualizarPainel } from "../execucao.ts";

const conexao = await abrirBanco();
try {
  const inicio = performance.now();
  const fechadas = await atualizarPainel(conexao.db);
  console.log(`Painel atualizado em ${((performance.now() - inicio) / 1000).toFixed(1)} s.`);
  for (const g of fechadas) {
    const motivo = g.pendente ? "estava com pendência" : "tinha ficado sem o refresh";
    console.log(`  ${g.dia}: a execução ${g.execucaoId} ${motivo}.`);
  }
  if (fechadas.length === 0) console.log("Nenhuma gravação estava em aberto.");
} catch (e) {
  console.error(`O painel não foi atualizado: ${mensagemDoErro(e)}`);
  process.exitCode = 1;
} finally {
  await conexao.fechar();
}
