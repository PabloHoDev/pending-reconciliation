/**
 * Restaura o demo: o branch `main` da Neon (produção) volta ao estado do `seed` (#140, ADR-0016).
 *
 *   NEON_API_KEY=... NEON_PROJECT_ID=... node scripts/restaurar-demo.ts
 *
 * Roda no workflow `restauracao.yml`, semanal e pelo "Restaurar agora" do operador. Saída: 0 restaurado, 2 recusado
 * (topologia, configuração ou resposta da Neon), 1 erro. A chave nunca vai para a saída.
 */
import { restaurarDemo, RestauracaoRecusada } from "./neon.ts";

try {
  const r = await restaurarDemo({
    projeto: process.env["NEON_PROJECT_ID"]?.trim() ?? "",
    chave: process.env["NEON_API_KEY"] ?? "",
    avisar: (m) => console.log(`::warning::${m}`),
  });
  console.log(
    `O ${r.alvo.name} voltou ao estado do ${r.fonte.name} (${r.operacoes.length} operações da Neon concluídas).`,
  );
} catch (e) {
  if (!(e instanceof RestauracaoRecusada)) throw e;
  console.log(`::error::${e.message}`);
  process.exitCode = 2;
}
