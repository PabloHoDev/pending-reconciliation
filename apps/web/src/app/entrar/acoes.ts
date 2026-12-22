"use server";

import { redirect } from "next/navigation";
import { z } from "@/lib/zod";
import { CODIGOS_DE_REGIAO } from "@/lib/personas";
import { apagarSessao, gravarSessao } from "@/servidor/sessao";

const esquemaDaEscolha = z.discriminatedUnion("persona", [
  z.object({ persona: z.literal("hub"), regiao: z.enum(CODIGOS_DE_REGIAO) }),
  z.object({ persona: z.enum(["central", "gestao"]) }),
]);

export interface EstadoDaEntrada {
  erro?: string;
}

/**
 * Entra como uma persona. É o único lugar em que a região vem do formulário: daqui ela vai selada para o cookie, e
 * toda ação depois disso a lê de lá (ADR-0004, item 4).
 */
export async function entrarComoPersona(
  _anterior: EstadoDaEntrada,
  dados: FormData,
): Promise<EstadoDaEntrada> {
  const escolha = esquemaDaEscolha.safeParse({
    persona: dados.get("persona"),
    regiao: dados.get("regiao") ?? undefined,
  });
  if (!escolha.success) return { erro: "Escolha uma persona e, para o hub, a região." };
  await gravarSessao(
    escolha.data.persona === "hub"
      ? { persona: "hub", regiao: escolha.data.regiao, emitidaEm: Date.now() }
      : { persona: escolha.data.persona, emitidaEm: Date.now() },
  );
  redirect("/");
}

export async function sair(): Promise<void> {
  await apagarSessao();
  redirect("/");
}
