import { createHmac } from "node:crypto";
import { ACOES_LIMITADAS, schema, type AcaoLimitada } from "@orvalia/db";
import { sql } from "drizzle-orm";
import type { BancoDaAplicacao } from "./autorizacao.ts";
import { PAPEL_DA_APLICACAO } from "./autorizacao.ts";

/**
 * Limite de taxa por IP do demo público (ADR-0004, item 1), contado no Postgres para valer entre instâncias do
 * servidor. Cada ação tem um máximo por janela fixa de tempo; a janela começa num múltiplo da duração dela.
 *
 * O IP nunca é gravado nem logado: vira chave por HMAC-SHA256 com `RATE_LIMIT_SECRET`, aqui, antes de qualquer
 * consulta, e o banco recusa chave que não seja um HMAC em hexadecimal. O IP vem só do cabeçalho que a plataforma
 * de hospedagem preenche (`ORV_CABECALHO_DO_IP`), nunca de um que o cliente escolha.
 */

export interface Limite {
  maximo: number;
  janelaMs: number;
}

const MINUTO = 60_000;

/** Os limites iniciais do ADR-0004, por IP. */
export const LIMITES_PADRAO: Record<AcaoLimitada, Limite> = {
  simulacao: { maximo: 5, janelaMs: 10 * MINUTO },
  edicao: { maximo: 30, janelaMs: 10 * MINUTO },
  download: { maximo: 20, janelaMs: 10 * MINUTO },
};

/** A variável que ajusta o limite de cada ação, no formato `máximo/minutos` (ex.: `5/10`). */
export const VARIAVEL_DO_LIMITE: Record<AcaoLimitada, string> = {
  simulacao: "ORV_LIMITE_SIMULACAO",
  edicao: "ORV_LIMITE_EDICAO",
  download: "ORV_LIMITE_DOWNLOAD",
};

/**
 * Os limites do ambiente. Um valor fora do formato não afrouxa nada: a ação fica com o padrão, e a lista de
 * variáveis inválidas volta para quem chamou avisar.
 */
export function lerLimites(env: Readonly<Record<string, string | undefined>>): {
  limites: Record<AcaoLimitada, Limite>;
  invalidas: string[];
} {
  const limites = { ...LIMITES_PADRAO };
  const invalidas: string[] = [];
  for (const acao of ACOES_LIMITADAS) {
    const nome = VARIAVEL_DO_LIMITE[acao];
    const valor = env[nome]?.trim();
    if (valor === undefined || valor === "") continue;
    const partes = /^(\d{1,5})\/(\d{1,4})$/.exec(valor);
    const maximo = Number(partes?.[1]);
    const minutos = Number(partes?.[2]);
    if (partes === null || maximo < 1 || minutos < 1) {
      invalidas.push(nome);
      continue;
    }
    limites[acao] = { maximo, janelaMs: minutos * MINUTO };
  }
  return { limites, invalidas };
}

export class SegredoDoLimiteInvalido extends Error {
  override name = "SegredoDoLimiteInvalido";
}

/** Chave do IP: HMAC-SHA256 em hexadecimal. Sem segredo, não há chave, e a ação é recusada por quem chamou. */
export function chaveDoIp(ip: string, segredo: string | undefined): string {
  if (segredo === undefined || segredo.length < 32) {
    throw new SegredoDoLimiteInvalido(
      "RATE_LIMIT_SECRET ausente ou com menos de 32 caracteres. Gere um com: openssl rand -base64 32",
    );
  }
  return createHmac("sha256", segredo).update(ip).digest("hex");
}

/** O cabeçalho que a Vercel preenche com o IP do cliente e que o cliente não consegue forjar. */
export const CABECALHO_DO_IP_PADRAO = "x-vercel-forwarded-for";

/** Todos os pedidos sem o cabeçalho da plataforma dividem a mesma conta: na dúvida, limita mais, não menos. */
export const IP_DESCONHECIDO = "desconhecido";

/**
 * O IP do cliente, do cabeçalho que a plataforma preenche. Quando a plataforma encadeia proxies, o primeiro da
 * lista é o cliente.
 */
export function ipDaRequisicao(
  cabecalhos: { get(nome: string): string | null },
  nomeDoCabecalho: string = CABECALHO_DO_IP_PADRAO,
): string {
  const ip = cabecalhos.get(nomeDoCabecalho)?.split(",")[0]?.trim();
  return ip === undefined || ip === "" ? IP_DESCONHECIDO : ip;
}

export type Consumo =
  { permitido: true; restantes: number } | { permitido: false; tenteEmSegundos: number };

/**
 * Conta mais uma ação da chave na janela atual e diz se ela cabe no limite. A contagem sobe num único
 * `INSERT … ON CONFLICT DO UPDATE`, atômico: dois pedidos ao mesmo tempo nunca leem a mesma contagem. O pedido
 * recusado também conta, então insistir não abre espaço.
 */
export async function consumir(
  db: BancoDaAplicacao,
  acao: AcaoLimitada,
  chave: string,
  limite: Limite,
  agora: number,
): Promise<Consumo> {
  const inicio = Math.floor(agora / limite.janelaMs) * limite.janelaMs;
  const { limites } = schema;
  const contagem = await db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DA_APLICACAO}`));
    const [linha] = await tx
      .insert(limites)
      .values({ acao, chave, janelaInicio: new Date(inicio), contagem: 1 })
      .onConflictDoUpdate({
        target: [limites.acao, limites.chave, limites.janelaInicio],
        set: { contagem: sql`${limites.contagem} + 1` },
      })
      .returning({ contagem: limites.contagem });
    if (linha === undefined) throw new Error("O upsert do limite de taxa não devolveu a contagem.");
    return linha.contagem;
  });
  if (contagem <= limite.maximo) {
    return { permitido: true, restantes: limite.maximo - contagem };
  }
  return {
    permitido: false,
    tenteEmSegundos: Math.max(1, Math.ceil((inicio + limite.janelaMs - agora) / 1000)),
  };
}
