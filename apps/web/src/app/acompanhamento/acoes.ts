"use server";

import { bancoDaAplicacao } from "@/servidor/banco";
import { editarPelaTela, type ResultadoDaTela } from "@/servidor/edicao";
import { contextoDaRequisicao } from "@/servidor/limite-da-requisicao";
import { lerSessao } from "@/servidor/sessao";

/**
 * Edita um campo de equipe (#126). Tudo o que chega aqui é entrada de visitante: a persona e a região vêm do cookie
 * selado, e `editarPelaTela` confere o resto no servidor (ADR-0004, item 4).
 */
export async function editarCampo(entrada: unknown): Promise<ResultadoDaTela> {
  const [sessao, contexto] = await Promise.all([lerSessao(), contextoDaRequisicao("edicao")]);
  return editarPelaTela(await bancoDaAplicacao(), sessao, entrada, contexto);
}
