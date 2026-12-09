/**
 * RN-01: o nome do parceiro como o motor compara com a carteira. Caixa, acento, pontuação e espaços repetidos não
 * fazem diferença: `Transluz  Logística Ltda.` e `TRANSLUZ LOGISTICA LTDA` são o mesmo nome.
 *
 * É a implementação do motor, escrita sem olhar a do gerador (`chaveDeNome`): se as duas concordam sobre os nomes
 * do extrato, o teste contra o gabarito prova; se não concordam, o teste mostra onde.
 */
export function normalizarNome(nome: string): string {
  return nome
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}
