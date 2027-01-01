import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "../lib/zod.ts";
import type { Finalidade } from "./selo.ts";

/**
 * O login do operador com GitHub OAuth (ADR-0004, item 5; ADR-0014). São duas idas ao GitHub, feitas aqui, no
 * servidor:
 *
 * 1. `urlDeAutorizacao`: o navegador vai ao GitHub com um `state` e o desafio PKCE (S256). O `state` e o verificador
 *    ficam num cookie selado, de 10 minutos, que só esta finalidade abre;
 * 2. `concluirLogin`: o GitHub volta com o `code`. O `state` tem que ser o do cookie (comparação em tempo constante),
 *    o código é trocado pelo token com o verificador, e o token serve uma vez só, para ler o ID numérico da conta.
 *    O token não é guardado.
 *
 * Quem decide se a conta é a do operador é o `ID numérico` (`OPERATOR_GITHUB_ID`), nunca o login, que pode ser trocado
 * e depois registrado por outra pessoa.
 */

export const AUTORIZAR = "https://github.com/login/oauth/authorize";
export const TROCAR_O_CODIGO = "https://github.com/login/oauth/access_token";
export const USUARIO = "https://api.github.com/user";

/** O caminho de volta do GitHub; o callback cadastrado no OAuth App é a origem pública mais este caminho. */
export const CAMINHO_DE_RETORNO = "/operador/retorno";

/** Quanto tempo o login pode ficar aberto no GitHub. */
export const VALIDADE_DO_LOGIN_MS = 10 * 60 * 1000;

/**
 * O prazo de cada chamada do servidor ao GitHub, no login e no disparo dos workflows (#233). Vale até o fim da leitura
 * do corpo: sem ele, um GitHub lento prenderia a função até a Vercel cortar.
 */
export const PRAZO_DO_GITHUB_MS = 10_000;

export const esquemaDoLogin = z.object({
  estado: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  verificador: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  emitidaEm: z.number().int().nonnegative(),
});
export type LoginEmAndamento = z.infer<typeof esquemaDoLogin>;

export const LOGIN_DO_GITHUB: Finalidade<LoginEmAndamento> = {
  rotulo: "orvalia/login-do-github/v1",
  esquema: esquemaDoLogin,
  validadeMs: VALIDADE_DO_LOGIN_MS,
};

/** Os três endereços do GitHub que o login usa. */
export interface EnderecosDoGithub {
  autorizar: string;
  trocarOCodigo: string;
  usuario: string;
}

export const ENDERECOS_DO_GITHUB: EnderecosDoGithub = {
  autorizar: AUTORIZAR,
  trocarOCodigo: TROCAR_O_CODIGO,
  usuario: USUARIO,
};

export interface ConfiguracaoDoGithub {
  clientId: string;
  clientSecret: string;
  operadorId: string;
  enderecos: EnderecosDoGithub;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * Os endereços do GitHub, ou os de um dublê na própria máquina (`ORV_GITHUB_DUBLE`, só para os testes de ponta a ponta,
 * #179). O dublê só vale com `ORV_AMBIENTE=local` e num endereço de loopback: em qualquer outro caso a variável
 * desliga o login (`undefined`), em vez de mandar o operador a um endereço que não é o do GitHub.
 */
export function lerEnderecosDoGithub(
  env: Record<string, string | undefined>,
): EnderecosDoGithub | undefined {
  const duble = env.ORV_GITHUB_DUBLE?.trim();
  if (!duble) return ENDERECOS_DO_GITHUB;
  if (env.ORV_AMBIENTE !== "local") return undefined;
  let base: URL;
  try {
    base = new URL(duble);
  } catch {
    return undefined;
  }
  if (base.protocol !== "http:" || !LOOPBACK.has(base.hostname) || base.pathname !== "/") {
    return undefined;
  }
  return {
    autorizar: new URL("/login/oauth/authorize", base).toString(),
    trocarOCodigo: new URL("/login/oauth/access_token", base).toString(),
    usuario: new URL("/user", base).toString(),
  };
}

/** O OAuth App e o ID do operador, do ambiente; `undefined` se faltar algum (o login fica fora do ar). */
export function lerConfiguracaoDoGithub(
  env: Record<string, string | undefined>,
): ConfiguracaoDoGithub | undefined {
  const clientId = env.AUTH_GITHUB_ID?.trim();
  const clientSecret = env.AUTH_GITHUB_SECRET?.trim();
  const operadorId = env.OPERATOR_GITHUB_ID?.trim();
  const enderecos = lerEnderecosDoGithub(env);
  if (
    !clientId ||
    !clientSecret ||
    !operadorId ||
    !/^[1-9]\d{0,19}$/.test(operadorId) ||
    enderecos === undefined
  ) {
    return undefined;
  }
  return { clientId, clientSecret, operadorId, enderecos };
}

const aleatorio = () => randomBytes(32).toString("base64url");
const desafio = (verificador: string) =>
  createHash("sha256").update(verificador).digest("base64url");

export function iniciarLogin(
  config: ConfiguracaoDoGithub,
  origem: string,
  agora: number,
): { url: string; login: LoginEmAndamento } {
  const login = { estado: aleatorio(), verificador: aleatorio(), emitidaEm: agora };
  const url = new URL(config.enderecos.autorizar);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: `${origem}${CAMINHO_DE_RETORNO}`,
    state: login.estado,
    code_challenge: desafio(login.verificador),
    code_challenge_method: "S256",
    allow_signup: "false",
  }).toString();
  return { url: url.toString(), login };
}

export interface ContaDoGithub {
  githubId: number;
  login: string;
  avatar: string | null;
}

export type ResultadoDoLogin =
  | { ok: true; conta: ContaDoGithub; operador: boolean }
  | { ok: false; motivo: "estado" | "github" | "configuracao" };

const esquemaDoToken = z.object({ access_token: z.string().min(1) });
const esquemaDaConta = z.object({
  id: z.number().int().positive(),
  login: z.string().min(1).max(39),
  avatar_url: z.string().nullable().optional(),
});

function mesmoEstado(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Só avatar do GitHub entra na tela (a CSP só libera esse domínio para imagem). */
function avatarDoGithub(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "avatars.githubusercontent.com"
      ? u.toString()
      : null;
  } catch {
    return null;
  }
}

/**
 * Conclui o login. Qualquer falha devolve só o tipo do motivo: o detalhe do GitHub (e o código) não vai para a tela
 * nem para o log.
 */
export async function concluirLogin(
  config: ConfiguracaoDoGithub | undefined,
  pedido: { code: string | null; state: string | null; origem: string },
  login: LoginEmAndamento | undefined,
  buscar: typeof fetch = fetch,
): Promise<ResultadoDoLogin> {
  if (config === undefined) return { ok: false, motivo: "configuracao" };
  if (
    login === undefined ||
    pedido.state === null ||
    pedido.code === null ||
    !mesmoEstado(pedido.state, login.estado) ||
    !/^[A-Za-z0-9_-]{1,100}$/.test(pedido.code)
  ) {
    return { ok: false, motivo: "estado" };
  }

  try {
    const resposta = await buscar(config.enderecos.trocarOCodigo, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code: pedido.code,
        redirect_uri: `${pedido.origem}${CAMINHO_DE_RETORNO}`,
        code_verifier: login.verificador,
      }),
      redirect: "error",
      signal: AbortSignal.timeout(PRAZO_DO_GITHUB_MS),
    });
    const token = esquemaDoToken.safeParse(await resposta.json());
    if (!resposta.ok || !token.success) return { ok: false, motivo: "github" };

    const usuario = await buscar(config.enderecos.usuario, {
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token.data.access_token}`,
        "user-agent": "orvalia-crp",
        "x-github-api-version": "2022-11-28",
      },
      redirect: "error",
      signal: AbortSignal.timeout(PRAZO_DO_GITHUB_MS),
    });
    const conta = esquemaDaConta.safeParse(await usuario.json());
    if (!usuario.ok || !conta.success) return { ok: false, motivo: "github" };

    return {
      ok: true,
      conta: {
        githubId: conta.data.id,
        login: conta.data.login,
        avatar: avatarDoGithub(conta.data.avatar_url),
      },
      operador: String(conta.data.id) === config.operadorId,
    };
  } catch {
    return { ok: false, motivo: "github" };
  }
}
