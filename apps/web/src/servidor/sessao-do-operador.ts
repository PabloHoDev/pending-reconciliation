import { cookies } from "next/headers";
import { LOGIN_DO_GITHUB, VALIDADE_DO_LOGIN_MS, type LoginEmAndamento } from "./github.ts";
import { SESSAO_DO_OPERADOR, type SessaoDoOperador } from "./operador.ts";
import { abrirComo, selarComo, VALIDADE_DA_SESSAO_MS } from "./selo.ts";

/**
 * Os cookies do operador (#133), com as mesmas regras do cookie da persona (ADR-0004, item 4): `httpOnly`,
 * `SameSite=Lax` (a volta do GitHub é uma navegação de primeiro nível), `Secure` e prefixo `__Host-` em produção.
 */
const PRODUCAO = process.env.NODE_ENV === "production";
const OPERADOR = PRODUCAO ? "__Host-orv-operador" : "orv-operador";
const LOGIN = PRODUCAO ? "__Host-orv-login-github" : "orv-login-github";

const opcoes = (maxAgeMs: number) => ({
  httpOnly: true,
  secure: PRODUCAO,
  sameSite: "lax" as const,
  path: "/",
  maxAge: maxAgeMs / 1000,
});

export async function lerSessaoDoOperador(): Promise<SessaoDoOperador | undefined> {
  const loja = await cookies();
  const selado = loja.get(OPERADOR)?.value;
  // Sem cookie, nem o segredo é exigido: o visitante navega mesmo sem SESSION_SECRET.
  if (selado === undefined) return undefined;
  return abrirComo(SESSAO_DO_OPERADOR, selado, process.env.SESSION_SECRET, Date.now());
}

export async function gravarSessaoDoOperador(sessao: SessaoDoOperador): Promise<void> {
  const loja = await cookies();
  loja.set(
    OPERADOR,
    selarComo(SESSAO_DO_OPERADOR, sessao, process.env.SESSION_SECRET),
    opcoes(VALIDADE_DA_SESSAO_MS),
  );
}

export async function apagarSessaoDoOperador(): Promise<void> {
  (await cookies()).delete(OPERADOR);
}

export async function gravarLoginEmAndamento(login: LoginEmAndamento): Promise<void> {
  const loja = await cookies();
  loja.set(
    LOGIN,
    selarComo(LOGIN_DO_GITHUB, login, process.env.SESSION_SECRET),
    opcoes(VALIDADE_DO_LOGIN_MS),
  );
}

/** Lê e apaga: o `state` serve uma vez só. */
export async function consumirLoginEmAndamento(): Promise<LoginEmAndamento | undefined> {
  const loja = await cookies();
  const selado = loja.get(LOGIN)?.value;
  loja.delete(LOGIN);
  if (selado === undefined) return undefined;
  return abrirComo(LOGIN_DO_GITHUB, selado, process.env.SESSION_SECRET, Date.now());
}
