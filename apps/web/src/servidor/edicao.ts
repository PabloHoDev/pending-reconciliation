import type { Sessao } from "../lib/personas.ts";
import {
  autorDaEdicao,
  autorizarCampo,
  editarCampoDaEquipe,
  esquemaDoPedido,
  type BancoDaAplicacao,
  type ResultadoDaEdicao,
} from "./autorizacao.ts";
import { chaveDoIp, consumir, SegredoDoLimiteInvalido, type Limite } from "./limite.ts";

/**
 * A edição que a tela de acompanhamento pede (#126), na ordem em que o servidor confere:
 *
 * 1. o pedido no formato, a persona e o campo dela (`autorizarCampo`). Isso sai antes do limite de taxa: quem não
 *    pode editar nada não gasta a cota de ninguém, e um visitante não enche `demo.limites`;
 * 2. o limite de taxa por IP (ADR-0004, item 1). O pedido recusado pelo limite não toca o protocolo;
 * 3. a edição, com a autorização inteira e a trilha (`editarCampoDaEquipe`), em nome de "persona X, IP com hash Y".
 *
 * Sem `RATE_LIMIT_SECRET` não há chave do IP, nem limite, nem autor: a edição é recusada.
 */

export type ResultadoDaTela =
  ResultadoDaEdicao | { ok: false; motivo: "limite_de_taxa" | "indisponivel"; mensagem: string };

export interface ContextoDaRequisicao {
  /** O IP do cliente, do cabeçalho da plataforma (`ipDaRequisicao`). Só vira HMAC aqui dentro. */
  ip: string;
  segredo: string | undefined;
  limite: Limite;
  agora: number;
}

export async function editarPelaTela(
  db: BancoDaAplicacao,
  sessao: Sessao | undefined,
  entrada: unknown,
  { ip, segredo, limite, agora }: ContextoDaRequisicao,
): Promise<ResultadoDaTela> {
  const pedido = esquemaDoPedido.safeParse(entrada);
  if (!pedido.success) {
    return { ok: false, motivo: "pedido_invalido", mensagem: "Pedido fora do formato." };
  }
  const campo = autorizarCampo(sessao, pedido.data.campo);
  if (!campo.ok) return campo;

  let chave: string;
  try {
    chave = chaveDoIp(ip, segredo);
  } catch (e) {
    if (!(e instanceof SegredoDoLimiteInvalido)) throw e;
    return {
      ok: false,
      motivo: "indisponivel",
      mensagem: "Edição indisponível: o servidor está sem o segredo do limite de taxa.",
    };
  }
  const consumo = await consumir(db, "edicao", chave, limite, agora);
  if (!consumo.permitido) {
    return {
      ok: false,
      motivo: "limite_de_taxa",
      mensagem: `Muitas edições seguidas deste endereço. Tente de novo em ${consumo.tenteEmSegundos} s.`,
    };
  }
  // `autorizarCampo` já recusou o pedido sem sessão; a conferência aqui é para o tipo.
  if (sessao === undefined) throw new Error("Edição autorizada sem sessão.");
  return editarCampoDaEquipe(db, sessao, entrada, autorDaEdicao(sessao, chave));
}
