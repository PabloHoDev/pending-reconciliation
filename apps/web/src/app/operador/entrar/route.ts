import { NextResponse } from "next/server";
import { iniciarLogin, lerConfiguracaoDoGithub } from "@/servidor/github";
import { gravarLoginEmAndamento } from "@/servidor/sessao-do-operador";

/** Começa o login do operador: guarda o `state` e o PKCE num cookie selado e manda o navegador ao GitHub (#133). */
export async function GET(requisicao: Request): Promise<Response> {
  const origem = new URL(requisicao.url).origin;
  const config = lerConfiguracaoDoGithub(process.env);
  if (config === undefined) {
    return NextResponse.redirect(new URL("/operador?resultado=configuracao", origem), 303);
  }
  const { url, login } = iniciarLogin(config, origem, Date.now());
  await gravarLoginEmAndamento(login);
  return NextResponse.redirect(url, 303);
}
