import { EQUIPES, type Equipe, type TabelaDoCadastro } from "@orvalia/db";
import { z } from "@/lib/zod";
import { lerParametro, type ParametrosDaUrl } from "./paginacao.ts";

/**
 * A tela do cadastro (#132, RN-13): as guias, o que a gestão da CRP pede ao servidor e os nomes que a tela mostra.
 * Tudo aqui é puro; quem confere a persona e escreve no banco é `servidor/cadastro.ts`.
 */

export const ABAS_DO_CADASTRO = ["avisos", "carteira", "equipe", "aliases", "trilha"] as const;
export type AbaDoCadastro = (typeof ABAS_DO_CADASTRO)[number];

export const NOMES_DAS_ABAS_DO_CADASTRO: Record<AbaDoCadastro, string> = {
  avisos: "Avisos para revisar",
  carteira: "Carteira",
  equipe: "Equipe",
  aliases: "Aliases",
  trilha: "Trilha do cadastro",
};

/** A guia da URL; sem ela, ou com um valor desconhecido, a fila de avisos, que é o trabalho do dia. */
export function lerAbaDoCadastro(parametros: ParametrosDaUrl): AbaDoCadastro {
  const aba = lerParametro(parametros, "aba");
  return (ABAS_DO_CADASTRO as readonly string[]).includes(aba ?? "")
    ? (aba as AbaDoCadastro)
    : "avisos";
}

/** RN-13: a decisão sobre um aviso de parecido. "É dele" vira alias; "não é" vira parceiro conhecido de fora. */
export const DECISOES_DO_AVISO = ["e_dele", "nao_e"] as const;
export type DecisaoDoAviso = (typeof DECISOES_DO_AVISO)[number];

export const NOMES_DAS_DECISOES: Record<DecisaoDoAviso, string> = {
  e_dele: "É dele",
  nao_e: "Não é",
};

/** O nome normalizado tem até 200 caracteres na tela: um nome do extrato maior que isso não é de parceiro. */
const NOME = z.string().trim().min(1).max(200);
const ID = z.number().int().positive();

/**
 * O pedido da gestão como chega do navegador: tudo aqui é entrada de visitante. O nome do aviso é só a chave para o
 * servidor achar o aviso na última gravação; o que vai para o banco é o que o motor gravou, nunca o texto do pedido.
 */
export const esquemaDoPedidoDoCadastro = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("decidir_aviso"), nome: NOME, decisao: z.enum(DECISOES_DO_AVISO) }),
  z.object({
    acao: z.literal("trocar_analista"),
    parceiroId: ID,
    equipe: z.enum(EQUIPES),
    analistaId: ID,
  }),
  z.object({ acao: z.literal("parceiro_na_carteira"), parceiroId: ID, ativo: z.boolean() }),
  z.object({ acao: z.literal("analista_ativo"), analistaId: ID, ativo: z.boolean() }),
]);

export type PedidoDoCadastro = z.input<typeof esquemaDoPedidoDoCadastro>;

export type MotivoDaRecusaDoCadastro =
  | "sem_sessao"
  | "persona_sem_cadastro"
  | "pedido_invalido"
  | "nao_encontrado"
  | "ja_decidido"
  | "regra_do_cadastro"
  | "limite_de_taxa"
  | "indisponivel";

export type ResultadoDoCadastro =
  | { ok: true; mensagem: string }
  | { ok: false; motivo: MotivoDaRecusaDoCadastro; mensagem: string };

export const NOMES_DAS_EQUIPES: Record<Equipe, string> = { hub: "Hub", central: "Central" };

export const NOMES_DAS_TABELAS_DO_CADASTRO: Record<TabelaDoCadastro, string> = {
  equipe: "Equipe",
  parceiros_carteira: "Carteira",
  parceiros_fora: "Parceiro de fora",
  parceiro_aliases: "Alias",
};
