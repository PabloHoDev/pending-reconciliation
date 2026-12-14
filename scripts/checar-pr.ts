/**
 * Confere o título e o corpo do Pull Request (workflow `.github/workflows/pr.yml`).
 *
 *   PR_TITULO="..." PR_CORPO="..." PR_AUTOR="..." node scripts/checar-pr.ts
 *
 * Os valores chegam por variável de ambiente, nunca interpolados no shell do workflow. Saída: 0 se o PR passa,
 * 1 com a lista do que corrigir.
 */
import { checarPr } from "./pr.ts";

const problemas = checarPr({
  titulo: process.env["PR_TITULO"] ?? "",
  corpo: process.env["PR_CORPO"] ?? "",
  autor: process.env["PR_AUTOR"] ?? "",
});

if (problemas.length === 0) {
  console.log("Título e corpo do PR em ordem.");
} else {
  // No GitHub Actions, `::error::` vira anotação no resumo da execução.
  for (const problema of problemas) console.log(`::error::${problema}`);
  console.log("\nEdite o título ou o corpo do PR: o check roda de novo sozinho.");
  process.exitCode = 1;
}
