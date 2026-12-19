import { AREAS, PROBLEMAS, STATUS, type Area, type Problema, type Status } from "@orvalia/db";
import { z } from "zod";

/**
 * O contrato de uma linha do extrato (raw → staging): cada campo que o motor usa tem um esquema Zod que converte o
 * texto do ERP para o tipo do banco ou aponta o problema. Uma linha com problema **não some**: os outros campos
 * continuam tipados, o campo ruim fica `null` e o problema vai para `staging.problemas` (docs/modelo-de-dados.md,
 * seção 2). Quem decide o que fazer com ela é o funil.
 */

export { PROBLEMAS, type Problema };

/** Só a primeira falha de cada campo interessa: ela vira o código do problema. */
function falhar(ctx: z.RefinementCtx, problema: Problema): typeof z.NEVER {
  ctx.addIssue({ code: "custom", message: problema, params: { problema } });
  return z.NEVER;
}

/** `dd/mm/aaaa` → `aaaa-mm-dd`, só se a data existe no calendário. */
export function dataBrParaIso(texto: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(texto);
  if (!m) return null;
  const [, dia, mes, ano] = m as unknown as [string, string, string, string];
  const data = new Date(Date.UTC(Number(ano), Number(mes) - 1, Number(dia)));
  const iso = `${ano}-${mes}-${dia}`;
  return data.toISOString().slice(0, 10) === iso ? iso : null;
}

/** `1.234,56` → 123456 centavos; o milhar é opcional e os dois decimais, obrigatórios. */
/**
 * O maior valor que cabe em `numeric(14,2)`, a coluna `valor` de `staging.extrato` e de `crp.protocolos`
 * (999.999.999.999,99). Acima disso a linha vira problema (RN-08), em vez de derrubar a carga do dia (#100).
 */
export const VALOR_MAXIMO_CENTAVOS = 99_999_999_999_999;

export function valorBrParaCentavos(texto: string): number | null {
  if (!/^-?(\d{1,3}(\.\d{3})+|\d+),\d{2}$/.test(texto)) return null;
  const negativo = texto.startsWith("-");
  const [inteiros = "", decimais = ""] = texto.replace("-", "").replaceAll(".", "").split(",");
  const centavos = Number(inteiros) * 100 + Number(decimais);
  return Number.isSafeInteger(centavos) ? (negativo ? -centavos : centavos) : null;
}

const enumDoErp = <T extends string>(
  valores: readonly T[],
  emBranco: Problema,
  desconhecido: Problema,
) =>
  z.string().transform((texto, ctx): T => {
    if (texto.trim() === "") return falhar(ctx, emBranco);
    return (valores as readonly string[]).includes(texto)
      ? (texto as T)
      : falhar(ctx, desconhecido);
  });

const data = (problema: Problema) =>
  z.string().transform((texto, ctx) => dataBrParaIso(texto) ?? falhar(ctx, problema));

export const CONTRATO_DA_LINHA = {
  PROTOCOLO: z
    .string()
    .transform((texto, ctx) =>
      /^RP-\d{4}-\d{7}$/.test(texto) ? texto : falhar(ctx, "protocolo_invalido"),
    ),
  PARCEIRO: z
    .string()
    .transform((texto, ctx) => (texto.trim() === "" ? falhar(ctx, "parceiro_em_branco") : texto)),
  AREA: enumDoErp<Area>(AREAS, "area_em_branco", "area_desconhecida"),
  STATUS: enumDoErp<Status>(STATUS, "status_em_branco", "status_desconhecido"),
  VALOR: z.string().transform((texto, ctx) => {
    const centavos = valorBrParaCentavos(texto);
    if (centavos === null) return falhar(ctx, "valor_ilegivel");
    if (centavos <= 0) return falhar(ctx, "valor_nao_positivo");
    return centavos <= VALOR_MAXIMO_CENTAVOS ? centavos : falhar(ctx, "valor_fora_da_faixa");
  }),
  DATA_DEPOSITO: data("data_deposito_invalida"),
  DATA_ENTRADA: data("data_entrada_invalida"),
} as const;

export type CampoDoContrato = keyof typeof CONTRATO_DA_LINHA;
export const CAMPOS_DO_CONTRATO = Object.keys(CONTRATO_DA_LINHA) as CampoDoContrato[];

type Tipado = { [C in CampoDoContrato]: z.output<(typeof CONTRATO_DA_LINHA)[C]> | null };

/** Aplica o contrato campo a campo: o que passa vem tipado, o que falha vem `null` com o problema. */
export function tiparCampos(campos: Record<CampoDoContrato, string>): {
  valores: Tipado;
  problemas: Problema[];
} {
  const valores = {} as Record<CampoDoContrato, unknown>;
  const problemas: Problema[] = [];
  for (const campo of CAMPOS_DO_CONTRATO) {
    const resultado = CONTRATO_DA_LINHA[campo].safeParse(campos[campo]);
    if (resultado.success) {
      valores[campo] = resultado.data;
    } else {
      valores[campo] = null;
      const issue = resultado.error.issues[0];
      const problema = issue?.code === "custom" ? issue.params?.["problema"] : undefined;
      // Todo campo chega como texto, então só os `falhar` acima podem recusar: outra coisa é bug do contrato.
      if (typeof problema !== "string") throw new Error(`Falha sem código no campo ${campo}`);
      problemas.push(problema as Problema);
    }
  }
  return { valores: valores as Tipado, problemas };
}
