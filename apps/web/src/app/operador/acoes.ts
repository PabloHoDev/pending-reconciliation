"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { bancoDaAplicacao } from "@/servidor/banco";
import { programarDefeito, removerDefeito } from "@/servidor/defeitos";
import { executarAcaoDoOperador } from "@/servidor/despacho";
import { apagarSessaoDoOperador, lerSessaoDoOperador } from "@/servidor/sessao-do-operador";

export interface EstadoDaAcao {
  ok?: boolean;
  mensagem?: string;
}

/** Gravar, avançar ou restaurar: confere o operador na própria ação e dispara o workflow (ADR-0014). */
export async function executarAcao(
  _anterior: EstadoDaAcao,
  dados: FormData,
): Promise<EstadoDaAcao> {
  return executarAcaoDoOperador(
    await lerSessaoDoOperador(),
    process.env.OPERATOR_GITHUB_ID,
    dados.get("acao"),
    process.env.ORV_ACOES_TOKEN,
    undefined,
    dados.get("motivo"),
  );
}

export async function programar(_anterior: EstadoDaAcao, dados: FormData): Promise<EstadoDaAcao> {
  const r = await programarDefeito(
    await bancoDaAplicacao(),
    await lerSessaoDoOperador(),
    process.env.OPERATOR_GITHUB_ID,
    { dia: dados.get("dia"), defeito: dados.get("defeito") },
  );
  if (r.ok) revalidatePath("/operador");
  return r;
}

export async function remover(_anterior: EstadoDaAcao, dados: FormData): Promise<EstadoDaAcao> {
  const r = await removerDefeito(
    await bancoDaAplicacao(),
    await lerSessaoDoOperador(),
    process.env.OPERATOR_GITHUB_ID,
    dados.get("dia"),
  );
  if (r.ok) revalidatePath("/operador");
  return r;
}

export async function sairComoOperador(): Promise<void> {
  await apagarSessaoDoOperador();
  redirect("/operador");
}
