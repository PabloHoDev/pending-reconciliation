"use server";

import { revalidatePath } from "next/cache";
import type { ResultadoDoCadastro } from "@/lib/cadastro";
import { bancoDaAplicacao } from "@/servidor/banco";
import { cadastrarPelaTela } from "@/servidor/cadastro";
import { contextoDaRequisicao } from "@/servidor/limite-da-requisicao";
import { lerSessao } from "@/servidor/sessao";

/**
 * Uma ação da gestão no cadastro (#132, RN-13). Tudo o que chega aqui é entrada de visitante: a persona vem do cookie
 * selado, e `cadastrarPelaTela` confere o resto no servidor. As ações gastam a mesma cota das edições (ADR-0004).
 */
export async function alterarCadastro(entrada: unknown): Promise<ResultadoDoCadastro> {
  const [sessao, contexto] = await Promise.all([lerSessao(), contextoDaRequisicao("edicao")]);
  const resultado = await cadastrarPelaTela(await bancoDaAplicacao(), sessao, entrada, contexto);
  if (resultado.ok) revalidatePath("/cadastro");
  return resultado;
}
