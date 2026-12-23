import { z } from "../lib/zod.ts";
import { VALIDADE_DA_SESSAO_MS, type Finalidade } from "./selo.ts";

/**
 * A sessão do operador (ADR-0004, item 5; ADR-0014): um cookie selado com finalidade própria, separado do cookie da
 * persona. Só a conta do operador ganha esse cookie, mas o cookie não basta: toda ação de operador chama
 * `autorizarOperador`, que confere de novo o ID numérico contra o `OPERATOR_GITHUB_ID` do servidor. Trocar o
 * operador no ambiente derruba as sessões antigas na próxima ação.
 */

export const esquemaDoOperador = z.object({
  githubId: z.number().int().positive(),
  login: z.string().min(1).max(39),
  avatar: z.string().nullable(),
  emitidaEm: z.number().int().nonnegative(),
});
export type SessaoDoOperador = z.infer<typeof esquemaDoOperador>;

export const SESSAO_DO_OPERADOR: Finalidade<SessaoDoOperador> = {
  rotulo: "orvalia/sessao-do-operador/v1",
  esquema: esquemaDoOperador,
  validadeMs: VALIDADE_DA_SESSAO_MS,
};

export type Autorizacao =
  { ok: true; operador: SessaoDoOperador } | { ok: false; mensagem: string };

/** A mesma recusa para quem não entrou e para a conta que não é a do operador: a tela não diz qual das duas. */
export const RECUSA_DO_OPERADOR =
  "Só o operador faz isso. Entre com a conta do GitHub do operador.";

export function autorizarOperador(
  sessao: SessaoDoOperador | undefined,
  operadorId: string | undefined,
): Autorizacao {
  const esperado = operadorId?.trim();
  if (sessao === undefined || !esperado || String(sessao.githubId) !== esperado) {
    return { ok: false, mensagem: RECUSA_DO_OPERADOR };
  }
  return { ok: true, operador: sessao };
}
