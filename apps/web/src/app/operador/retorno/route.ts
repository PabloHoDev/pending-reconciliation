import { NextResponse } from "next/server";
import { concluirLogin, lerConfiguracaoDoGithub } from "@/servidor/github";
import { consumirLoginEmAndamento, gravarSessaoDoOperador } from "@/servidor/sessao-do-operador";

/**
 * A volta do GitHub (#133). Só a conta do operador ganha a sessão de operador; qualquer outra continua visitante, sem
 * cookie novo. O resultado vai para a tela só como um código, nunca o que o GitHub respondeu.
 */
export async function GET(requisicao: Request): Promise<Response> {
  const url = new URL(requisicao.url);
  const login = await consumirLoginEmAndamento();
  const resultado = await concluirLogin(
    lerConfiguracaoDoGithub(process.env),
    {
      code: url.searchParams.get("code"),
      state: url.searchParams.get("state"),
      origem: url.origin,
    },
    login,
  );
  let destino = "/operador?resultado=";
  if (!resultado.ok) destino += resultado.motivo;
  else if (!resultado.operador) destino += "visitante";
  else {
    await gravarSessaoDoOperador({ ...resultado.conta, emitidaEm: Date.now() });
    destino = "/operador";
  }
  return NextResponse.redirect(new URL(destino, url.origin), 303);
}
