import { describe, expect, it } from "vitest";
import { LIMITE_DA_MENSAGEM, mensagemDoErro } from "./erros.ts";

/** Como o Drizzle embrulha um erro do banco: a consulta e os parâmetros na mensagem, o Postgres na causa. */
function erroDoDrizzle(causa: unknown, params = "x".repeat(6_000_000)) {
  return new Error(
    `Failed query: insert into staging.extrato (...) select ...\nparams: ${params}`,
    {
      cause: causa,
    },
  );
}

const doPostgres = (campos: Record<string, unknown>) =>
  Object.assign(new Error(String(campos["message"])), campos);

describe("mensagemDoErro (#101)", () => {
  it("prefere a causa do Postgres, com código, detalhe e restrição, e nunca os parâmetros", () => {
    const m = mensagemDoErro(
      erroDoDrizzle(
        doPostgres({
          message: 'duplicate key value violates unique constraint "x_pkey"',
          code: "23505",
          detail: "Key (id)=(1) already exists.",
          constraint: "x_pkey",
          table: "extrato",
        }),
      ),
    );
    expect(m).toBe(
      [
        'duplicate key value violates unique constraint "x_pkey" (SQLSTATE 23505)',
        "Detalhe: Key (id)=(1) already exists.",
        "Restrição: x_pkey",
        "Tabela: extrato",
      ].join("\n"),
    );
  });

  it("acha a causa do banco em qualquer ponto da cadeia", () => {
    const fundo = doPostgres({ message: "numeric field overflow", code: "22003" });
    const m = mensagemDoErro(new Error("transação", { cause: erroDoDrizzle(fundo) }));
    expect(m).toBe("numeric field overflow (SQLSTATE 22003)");
  });

  it("sem erro do banco, usa a mensagem mais interna e corta os parâmetros", () => {
    const m = mensagemDoErro(erroDoDrizzle(undefined));
    expect(m).toBe("Failed query: insert into staging.extrato (...) select ...");
  });

  it("nunca passa do limite, e aceita o que não é Error", () => {
    expect(mensagemDoErro(new Error("a".repeat(10_000)))).toHaveLength(LIMITE_DA_MENSAGEM);
    expect(mensagemDoErro("texto solto")).toBe("texto solto");
    expect(mensagemDoErro(null)).toBe("null");
  });

  it("não entra em laço numa cadeia circular", () => {
    const a = new Error("a");
    const b = new Error("b", { cause: a });
    (a as { cause?: unknown }).cause = b;
    expect(mensagemDoErro(a)).toMatch(/^[ab]$/);
  });
});
