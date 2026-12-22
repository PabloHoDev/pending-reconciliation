import type { Equipe } from "@orvalia/db";
import { z } from "@/lib/zod";

/**
 * As personas de demonstração (telas.md, seção 1). O visitante é quem não tem sessão; o operador entra por GitHub
 * (#133) e não vive neste cookie.
 */
export const PERSONAS = ["hub", "central", "gestao"] as const;
export type Persona = (typeof PERSONAS)[number];

export const NOMES_DAS_PERSONAS: Record<Persona | "visitante", string> = {
  visitante: "Visitante",
  hub: "Analista do hub",
  central: "Analista da Central",
  gestao: "Gestão da CRP",
};

export const DESCRICOES_DAS_PERSONAS: Record<Persona, string> = {
  hub: "Edita analista, estágio e observação do hub nos protocolos da sua região.",
  central: "Edita analista, estágio e observação da Central em qualquer região.",
  gestao: "Mantém o cadastro: decide os avisos de parecido, a carteira e a equipe (RN-13).",
};

/** As regiões do mundo sintético (`crp.regioes`): R01 a R13. */
export const CODIGOS_DE_REGIAO = Array.from(
  { length: 13 },
  (_, i) => `R${String(i + 1).padStart(2, "0")}`,
);

/** RN-09: os campos de `crp.protocolos` que cada equipe edita, com o nome da coluna no Drizzle. */
export const CAMPOS_DA_EQUIPE = {
  hub: ["analistaHub", "estagioHub", "obsHub"],
  central: ["analistaCentral", "estagioCentral", "obsCentral"],
} as const satisfies Record<Equipe, readonly string[]>;

export type CampoDaEquipe = (typeof CAMPOS_DA_EQUIPE)[Equipe][number];
export const CAMPOS_EDITAVEIS: readonly CampoDaEquipe[] = [
  ...CAMPOS_DA_EQUIPE.hub,
  ...CAMPOS_DA_EQUIPE.central,
];

/** A equipe por trás da persona, quando ela edita protocolo. A gestão não edita protocolo nenhum. */
export function equipeDaPersona(persona: Persona): Equipe | undefined {
  return persona === "gestao" ? undefined : persona;
}

/**
 * O conteúdo da sessão selada (ADR-0004, item 4): persona, região só para o hub e quando foi emitida. A região é
 * obrigatória no hub e proibida nas outras, para uma sessão da Central nunca carregar região por engano.
 */
export const esquemaDaSessao = z
  .discriminatedUnion("persona", [
    z.object({
      persona: z.literal("hub"),
      regiao: z.enum(CODIGOS_DE_REGIAO),
      emitidaEm: z.number().int().nonnegative(),
    }),
    z.object({
      persona: z.enum(["central", "gestao"]),
      emitidaEm: z.number().int().nonnegative(),
    }),
  ])
  .readonly();

export type Sessao = z.infer<typeof esquemaDaSessao>;
