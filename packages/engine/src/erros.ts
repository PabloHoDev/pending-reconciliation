/**
 * A mensagem de um erro para `audit.execucoes.mensagem` e para o log (#101): a causa, em poucas linhas.
 *
 * O Drizzle embrulha o erro do banco num `Failed query: <SQL> params: <parâmetros>` e guarda o erro do Postgres em
 * `cause`. Como a carga em massa manda o lote inteiro como um parâmetro (ADR-0006), essa mensagem chega a megabytes de
 * extrato e esconde a causa. Aqui a cadeia de `cause` é percorrida, a mensagem do Postgres vem primeiro (com código,
 * detalhe e restrição) e os parâmetros nunca entram.
 */

/** Teto da mensagem gravada: cabe na tela e no log sem esconder nada que importe. */
export const LIMITE_DA_MENSAGEM = 2000;

interface ErroDoBanco {
  message: string;
  code: string;
  detail?: unknown;
  constraint?: unknown;
  table?: unknown;
  column?: unknown;
}

/** SQLSTATE: cinco caracteres, dígitos e letras maiúsculas. */
const ehErroDoBanco = (x: unknown): x is ErroDoBanco =>
  typeof x === "object" &&
  x !== null &&
  typeof (x as { code?: unknown }).code === "string" &&
  /^[0-9A-Z]{5}$/.test((x as { code: string }).code) &&
  typeof (x as { message?: unknown }).message === "string";

const textoDe = (x: unknown) => (x instanceof Error ? x.message : String(x));
const preenchido = (x: unknown): x is string => typeof x === "string" && x.trim() !== "";

export function mensagemDoErro(e: unknown): string {
  const cadeia: unknown[] = [];
  for (let atual: unknown = e; atual !== undefined && atual !== null && cadeia.length < 10;) {
    cadeia.push(atual);
    atual = typeof atual === "object" ? (atual as { cause?: unknown }).cause : undefined;
  }
  const banco = cadeia.find(ehErroDoBanco);
  let texto: string;
  if (banco) {
    const partes = [`${banco.message} (SQLSTATE ${banco.code})`];
    if (preenchido(banco.detail)) partes.push(`Detalhe: ${banco.detail}`);
    if (preenchido(banco.constraint)) partes.push(`Restrição: ${banco.constraint}`);
    if (preenchido(banco.table)) {
      partes.push(`Tabela: ${banco.table}${preenchido(banco.column) ? `.${banco.column}` : ""}`);
    }
    texto = partes.join("\n");
  } else {
    texto = textoDe(cadeia.at(-1) ?? e);
  }
  // Os parâmetros de uma consulta nunca entram: podem ser o extrato inteiro.
  texto = (texto.split(/\bparams:/)[0] ?? "").trimEnd();
  return texto.length > LIMITE_DA_MENSAGEM ? `${texto.slice(0, LIMITE_DA_MENSAGEM - 1)}…` : texto;
}
