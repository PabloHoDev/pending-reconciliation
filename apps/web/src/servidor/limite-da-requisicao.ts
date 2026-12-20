import type { AcaoLimitada } from "@orvalia/db";
import { headers } from "next/headers";
import type { BancoDaAplicacao } from "./autorizacao.ts";
import { chaveDoIp, consumir, ipDaRequisicao, lerLimites, type Consumo } from "./limite.ts";

let avisado = false;

/**
 * O limite de taxa da requisição atual, para as Server Actions e as rotas de download: o IP vem do cabeçalho da
 * plataforma e sai daqui já como HMAC.
 */
export async function limitarRequisicao(
  db: BancoDaAplicacao,
  acao: AcaoLimitada,
): Promise<Consumo> {
  const { limites, invalidas } = lerLimites(process.env);
  if (invalidas.length > 0 && !avisado) {
    avisado = true;
    // Só o nome da variável vai para o log, nunca valor nem IP.
    console.warn(
      `Limite de taxa fora do formato máximo/minutos, usando o padrão: ${invalidas.join(", ")}`,
    );
  }
  const ip = ipDaRequisicao(await headers(), process.env.ORV_CABECALHO_DO_IP);
  return consumir(
    db,
    acao,
    chaveDoIp(ip, process.env.RATE_LIMIT_SECRET),
    limites[acao],
    Date.now(),
  );
}
