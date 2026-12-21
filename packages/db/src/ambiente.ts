/**
 * Qual banco um processo pode abrir (ADR-0002): a decisão é uma função pura das variáveis de ambiente, para
 * ser testada em todas as combinações sem banco nenhum.
 *
 * - Sem `DATABASE_URL`: PGlite local (`PGLITE_DIR` ou a pasta padrão).
 * - Com `DATABASE_URL`: o processo diz onde está, com `ORV_AMBIENTE` = `local`, `preview` ou `producao`.
 * - `local` é o PGlite da máquina servido pelo protocolo do Postgres (`npm run db:servir`): só vale com host de
 *   loopback, e por isso dispensa `ORV_HOST_PRODUCAO`.
 * - `producao` só vale com `NODE_ENV=production`.
 * - Com `DATABASE_URL`, `ORV_HOST_PRODUCAO` é obrigatória: sem ela não dá para saber se a URL é a de produção.
 * - Uma URL que aponta para `ORV_HOST_PRODUCAO` só vale em produção, e produção só vale com essa URL.
 * - Em teste (`NODE_ENV=test`), nenhuma `DATABASE_URL` é aceita.
 *
 * Nenhuma mensagem mostra a URL: ela carrega a senha.
 */

export const AMBIENTES_REMOTOS = ["local", "preview", "producao"] as const;
export type AmbienteRemoto = (typeof AMBIENTES_REMOTOS)[number];

export type Conexao =
  | { tipo: "pglite"; pasta: string | undefined }
  | { tipo: "postgres"; url: string; ambiente: AmbienteRemoto; host: string };

export type Ambiente = Readonly<Record<string, string | undefined>>;

/** Os hosts que só alcançam a própria máquina. */
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export class ConexaoRecusada extends Error {
  override name = "ConexaoRecusada";
}

const valor = (env: Ambiente, nome: string) => {
  const v = env[nome]?.trim();
  return v === undefined || v === "" ? undefined : v;
};

export function decidirConexao(env: Ambiente): Conexao {
  const url = valor(env, "DATABASE_URL");
  const ambiente = valor(env, "ORV_AMBIENTE");
  const nodeEnv = valor(env, "NODE_ENV");

  if (url === undefined) {
    if (ambiente === "producao") {
      throw new ConexaoRecusada(
        "ORV_AMBIENTE=producao sem DATABASE_URL: produção nunca usa o banco local.",
      );
    }
    return { tipo: "pglite", pasta: valor(env, "PGLITE_DIR") };
  }

  if (nodeEnv === "test") {
    throw new ConexaoRecusada(
      "DATABASE_URL definida durante os testes. Testes rodam só no PGlite (criarBancoDeTeste).",
    );
  }

  if (!AMBIENTES_REMOTOS.includes(ambiente as AmbienteRemoto)) {
    throw new ConexaoRecusada(
      "DATABASE_URL definida sem ORV_AMBIENTE. Use ORV_AMBIENTE=local, preview ou producao, " +
        "ou tire a DATABASE_URL para usar o PGlite local.",
    );
  }
  const remoto = ambiente as AmbienteRemoto;

  if (remoto === "producao" && nodeEnv !== "production") {
    throw new ConexaoRecusada(
      "ORV_AMBIENTE=producao fora de NODE_ENV=production. Seed, testes e experimentos nunca rodam em produção.",
    );
  }

  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    throw new ConexaoRecusada("DATABASE_URL não é uma URL válida.");
  }
  if (host === "") throw new ConexaoRecusada("DATABASE_URL sem host.");

  if (remoto === "local") {
    if (!LOOPBACK.has(host)) {
      throw new ConexaoRecusada(
        `ORV_AMBIENTE=local só aceita um banco da própria máquina, mas a DATABASE_URL aponta para ${host}.`,
      );
    }
    return { tipo: "postgres", url, ambiente: remoto, host };
  }

  const hostProducao = valor(env, "ORV_HOST_PRODUCAO")?.toLowerCase();
  if (hostProducao === undefined) {
    throw new ConexaoRecusada(
      "DATABASE_URL definida sem ORV_HOST_PRODUCAO. Sem o host de produção não dá para garantir que a URL " +
        "não é a de produção.",
    );
  }
  if (host === hostProducao && remoto !== "producao") {
    throw new ConexaoRecusada(
      `DATABASE_URL aponta para o banco de produção (${host}), mas ORV_AMBIENTE=${remoto}.`,
    );
  }
  if (host !== hostProducao && remoto === "producao") {
    throw new ConexaoRecusada(
      `ORV_AMBIENTE=producao, mas a DATABASE_URL aponta para ${host}, não para o banco de produção.`,
    );
  }

  return { tipo: "postgres", url, ambiente: remoto, host };
}
