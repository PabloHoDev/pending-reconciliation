/**
 * RN-01: o nome do parceiro como o motor compara com a carteira. Caixa, acento, pontuação e espaços repetidos não
 * fazem diferença: `Transluz  Logística Ltda.` e `TRANSLUZ LOGISTICA LTDA` são o mesmo nome.
 *
 * Fica no domínio porque define `crp.parceiros_carteira.nome_normalizado`: quem grava a carteira (a implantação) e
 * quem compara com ela (o motor) precisam da mesma regra. Foi escrita sem olhar a do gerador (`chaveDeNome`), que
 * só serve para o mundo não ter dois nomes iguais; o teste contra o gabarito mostra se as duas discordam.
 */
export function normalizarNome(nome: string): string {
  return nome
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}
