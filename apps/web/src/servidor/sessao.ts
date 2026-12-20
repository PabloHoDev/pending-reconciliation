import { cookies } from "next/headers";
import type { Sessao } from "../lib/personas.ts";
import { VALIDADE_DA_SESSAO_MS, abrir, selar } from "./selo.ts";

/**
 * O cookie da persona (ADR-0004, item 4): `httpOnly`, `Secure`, `SameSite=Lax`, 8 horas. Fora de produção o
 * `Secure` cai, porque o `next dev` serve em http e o navegador não devolveria o cookie. O nome com `__Host-` (só
 * em produção) prende o cookie ao domínio exato, sem subdomínio nem caminho.
 */
const NOME = process.env.NODE_ENV === "production" ? "__Host-orv-persona" : "orv-persona";

/** A sessão da requisição, ou `undefined` para o visitante (cookie ausente, adulterado ou vencido). */
export async function lerSessao(): Promise<Sessao | undefined> {
  const loja = await cookies();
  return abrir(loja.get(NOME)?.value, process.env.SESSION_SECRET, Date.now());
}

/** Só em Server Action ou Route Handler: grava a persona escolhida. */
export async function gravarSessao(sessao: Sessao): Promise<void> {
  const loja = await cookies();
  loja.set(NOME, selar(sessao, process.env.SESSION_SECRET), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: VALIDADE_DA_SESSAO_MS / 1000,
  });
}

export async function apagarSessao(): Promise<void> {
  const loja = await cookies();
  loja.delete(NOME);
}
