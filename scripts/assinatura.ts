/**
 * Assinatura de ferramenta em texto que entra no histórico (CLAUDE.md: "sem assinatura de ferramenta em commits, PRs ou
 * documentos"). No _Squash and merge_ o corpo do PR vira o corpo do commit da `main`, que não se reescreve: a regra
 * precisa valer antes do merge (#178).
 *
 * Só as ferramentas de geração de código: um `Co-authored-by` de pessoa, ou o do Dependabot, que o próprio GitHub
 * põe, não é assinatura.
 */

const FERRAMENTAS = "claude|anthropic|copilot|chatgpt|openai|cursor|codeium|gemini|tabnine";

/** O rodapé de propaganda, a coautoria atribuída a uma ferramenta e o link de propaganda. */
export const PADROES_DE_ASSINATURA: readonly RegExp[] = [
  new RegExp(String.raw`generated\s+(?:with|by)\s*\[?\s*(?:${FERRAMENTAS})`, "i"),
  new RegExp(String.raw`co-authored-by:[^\n]*(?:${FERRAMENTAS})`, "i"),
  /claude\.ai\/code/i,
];

/** As linhas do texto que trazem assinatura de ferramenta, sem os espaços das pontas, na ordem do texto. */
export function linhasComAssinatura(texto: string): string[] {
  return texto
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((linha) => PADROES_DE_ASSINATURA.some((p) => p.test(linha)))
    .map((linha) => linha.trim());
}
