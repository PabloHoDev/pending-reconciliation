import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { esquemaDaSessao, type Sessao } from "../lib/personas.ts";

/**
 * Cookie selado das personas (ADR-0004, item 4): o conteúdo vai cifrado e autenticado com AES-256-GCM, então o
 * navegador não lê nem altera a persona ou a região. Qualquer byte trocado derruba a autenticação e a sessão é
 * recusada, nunca "corrigida".
 *
 * A chave sai do `SESSION_SECRET` por HKDF, com um rótulo próprio: o mesmo segredo nunca é usado cru, e outro uso
 * dele no futuro terá outra chave. O formato leva a versão na frente (`v1.`) para a troca de algoritmo não aceitar
 * cookie velho por engano.
 */

/** Validade da sessão: 8 horas a partir da emissão. */
export const VALIDADE_DA_SESSAO_MS = 8 * 60 * 60 * 1000;

const VERSAO = "v1";
const TAMANHO_DO_IV = 12;
const TAMANHO_DA_ETIQUETA = 16;
/** Folga para o relógio de outra instância do servidor, que pode estar uns segundos adiantado. */
const FOLGA_DO_RELOGIO_MS = 60 * 1000;
/** Um segredo de `openssl rand -base64 32` tem 44 caracteres; abaixo de 32 é curto demais. */
const TAMANHO_MINIMO_DO_SEGREDO = 32;

export class SegredoDaSessaoInvalido extends Error {
  override name = "SegredoDaSessaoInvalido";
}

function chave(segredo: string | undefined): Buffer {
  if (segredo === undefined || segredo.length < TAMANHO_MINIMO_DO_SEGREDO) {
    throw new SegredoDaSessaoInvalido(
      `SESSION_SECRET ausente ou com menos de ${TAMANHO_MINIMO_DO_SEGREDO} caracteres. Gere um com: openssl rand -base64 32`,
    );
  }
  return Buffer.from(hkdfSync("sha256", segredo, "", "orvalia/sessao-da-persona/v1", 32));
}

export function selar(sessao: Sessao, segredo: string | undefined): string {
  const conteudo = esquemaDaSessao.parse(sessao);
  const iv = randomBytes(TAMANHO_DO_IV);
  const cifra = createCipheriv("aes-256-gcm", chave(segredo), iv);
  cifra.setAAD(Buffer.from(VERSAO));
  const cifrado = Buffer.concat([cifra.update(JSON.stringify(conteudo), "utf8"), cifra.final()]);
  const pacote = Buffer.concat([iv, cifrado, cifra.getAuthTag()]);
  return `${VERSAO}.${pacote.toString("base64url")}`;
}

/**
 * Abre o cookie e devolve a sessão, ou `undefined` se ele estiver adulterado, for de outro segredo, estiver fora do
 * formato ou vencido. O motivo não volta para quem chama: para o servidor, qualquer um desses é "sem sessão".
 */
export function abrir(
  selado: string | undefined,
  segredo: string | undefined,
  agora: number,
): Sessao | undefined {
  // Sem cookie é visitante, e o visitante navega mesmo sem SESSION_SECRET configurado.
  if (selado === undefined) return undefined;
  const k = chave(segredo);
  if (!selado.startsWith(`${VERSAO}.`)) return undefined;
  const pacote = Buffer.from(selado.slice(VERSAO.length + 1), "base64url");
  if (pacote.length <= TAMANHO_DO_IV + TAMANHO_DA_ETIQUETA) return undefined;

  let texto: string;
  try {
    const decifra = createDecipheriv("aes-256-gcm", k, pacote.subarray(0, TAMANHO_DO_IV));
    decifra.setAAD(Buffer.from(VERSAO));
    decifra.setAuthTag(pacote.subarray(pacote.length - TAMANHO_DA_ETIQUETA));
    texto = Buffer.concat([
      decifra.update(pacote.subarray(TAMANHO_DO_IV, pacote.length - TAMANHO_DA_ETIQUETA)),
      decifra.final(),
    ]).toString("utf8");
  } catch {
    return undefined;
  }

  let json: unknown;
  try {
    json = JSON.parse(texto);
  } catch {
    return undefined;
  }
  const sessao = esquemaDaSessao.safeParse(json);
  if (!sessao.success) return undefined;
  const idade = agora - sessao.data.emitidaEm;
  // Emitida no futuro (além da folga) também é recusada: não dá para estender a validade adiantando a emissão.
  if (idade < -FOLGA_DO_RELOGIO_MS || idade > VALIDADE_DA_SESSAO_MS) return undefined;
  return sessao.data;
}
