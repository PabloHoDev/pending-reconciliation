import type { AcaoLimitada } from "@orvalia/db";
import { headers } from "next/headers";
import type { BancoDaAplicacao } from "./autorizacao.ts";
import type { ContextoDaRequisicao } from "./edicao.ts";
import { chaveDoIp, consumir, ipDaRequisicao, lerLimites, type Consumo } from "./limite.ts";

let avisado = false;

/**
 * O que o limite de taxa precisa saber da requisição atual: o IP (do cabeçalho da plataforma), o segredo do HMAC e o
 * limite da ação, já com os ajustes do ambiente.
 */
export async function contextoDaRequisicao(acao: AcaoLimitada): Promise<ContextoDaRequisicao> {
  const { limites, invalidas } = lerLimites(process.env);
  if (invalidas.length > 0 && !avisado) {
    avisado = true;
    // Só o nome da variável vai para o log, nunca valor nem IP.
    console.warn(
      `Limite de taxa fora do formato máximo/minutos, usando o padrão: ${invalidas.join(", ")}`,
    );
  }
  return {
    ip: ipDaRequisicao(await headers(), process.env.ORV_CABECALHO_DO_IP),
    segredo: process.env.RATE_LIMIT_SECRET,
    limite: limites[acao],
    agora: Date.now(),
  };
}

/**
 * O limite de taxa da requisição atual, para as Server Actions e as rotas de download: o IP sai daqui já como HMAC.
 */
export async function limitarRequisicao(
  db: BancoDaAplicacao,
  acao: AcaoLimitada,
): Promise<Consumo> {
  const { ip, segredo, limite, agora } = await contextoDaRequisicao(acao);
  return consumir(db, acao, chaveDoIp(ip, segredo), limite, agora);
}
