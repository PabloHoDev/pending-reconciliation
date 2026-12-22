"use server";

import { redirect } from "next/navigation";
import { enderecoDoResultado } from "@/lib/simulacao";
import { bancoDaAplicacao } from "@/servidor/banco";
import { contextoDaRequisicao } from "@/servidor/limite-da-requisicao";
import { simularPelaTela } from "@/servidor/simulacao";

export interface EstadoDaSimulacao {
  mensagem: string | null;
}

/**
 * "Simular agora" (#129). O defeito e a aba de destino chegam do formulário e são entrada de visitante:
 * `simularPelaTela` confere o defeito, o cache, o limite por IP e a trava no servidor (ADR-0004).
 */
export async function simularAgora(
  _anterior: EstadoDaSimulacao,
  formulario: FormData,
): Promise<EstadoDaSimulacao> {
  const contexto = await contextoDaRequisicao("simulacao");
  const r = await simularPelaTela(await bancoDaAplicacao(), formulario.get("defeito"), contexto);
  if (!r.ok) return { mensagem: r.mensagem };
  redirect(enderecoDoResultado(r.execucaoId, formulario.get("aba"), r.doCache));
}
