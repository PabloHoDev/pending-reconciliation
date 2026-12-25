/**
 * Um dublê do GitHub para os testes de ponta a ponta do operador (#179): responde pelos três endereços do login
 * (`apps/web/src/servidor/github.ts`) numa porta de loopback, e a aplicação chega a ele por `ORV_GITHUB_DUBLE`, que só
 * vale com `ORV_AMBIENTE=local`. Nenhum teste fala com o GitHub de verdade.
 *
 *   node e2e/github-duble.ts [--porta 5435]
 *
 * Ele faz o que o GitHub faz no fluxo, e confere o que a aplicação manda:
 *
 * - `GET /login/oauth/authorize`: guarda o desafio PKCE e volta ao `redirect_uri` com um código e o mesmo `state`;
 * - `POST /login/oauth/access_token`: troca o código pelo token só com o `client_id`, o segredo e o verificador certos;
 * - `GET /user`: devolve a conta da vez, que o teste escolhe com `POST /dubles/conta`.
 */
import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { parseArgs } from "node:util";
import {
  CLIENTE_DO_OAUTH,
  OPERADOR_DOS_TESTES,
  PORTA_DO_GITHUB,
  SEGREDO_DO_OAUTH,
} from "./dubles.ts";

const { values } = parseArgs({
  options: { porta: { type: "string", default: String(PORTA_DO_GITHUB) } },
});

interface Conta {
  id: number;
  login: string;
}

let contaDaVez: Conta = { ...OPERADOR_DOS_TESTES };
const codigos = new Map<string, { desafio: string; conta: Conta }>();
const tokens = new Map<string, Conta>();

const aleatorio = () => randomBytes(16).toString("hex");

function responder(res: ServerResponse, status: number, corpo: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(corpo));
}

async function lerCorpo(req: IncomingMessage): Promise<string> {
  let corpo = "";
  for await (const parte of req) corpo += String(parte);
  return corpo;
}

const servidor = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);
  try {
    if (req.method === "GET" && url.pathname === "/saude") return responder(res, 200, { ok: true });

    if (req.method === "POST" && url.pathname === "/dubles/conta") {
      const conta = JSON.parse(await lerCorpo(req)) as Conta;
      contaDaVez = { id: Number(conta.id), login: String(conta.login) };
      return responder(res, 200, contaDaVez);
    }

    if (req.method === "GET" && url.pathname === "/login/oauth/authorize") {
      const p = url.searchParams;
      const volta = p.get("redirect_uri");
      const desafio = p.get("code_challenge");
      const estado = p.get("state");
      if (
        p.get("client_id") !== CLIENTE_DO_OAUTH ||
        volta === null ||
        p.get("code_challenge_method") !== "S256" ||
        !desafio ||
        !estado
      ) {
        return responder(res, 400, { error: "pedido de autorização inválido" });
      }
      const codigo = aleatorio();
      codigos.set(codigo, { desafio, conta: contaDaVez });
      const destino = new URL(volta);
      destino.search = new URLSearchParams({ code: codigo, state: estado }).toString();
      res.writeHead(302, { location: destino.toString() });
      return res.end();
    }

    if (req.method === "POST" && url.pathname === "/login/oauth/access_token") {
      const p = new URLSearchParams(await lerCorpo(req));
      const codigo = p.get("code") ?? "";
      const pedido = codigos.get(codigo);
      const verificador = p.get("code_verifier") ?? "";
      const desafio = createHash("sha256").update(verificador).digest("base64url");
      if (
        pedido === undefined ||
        p.get("client_id") !== CLIENTE_DO_OAUTH ||
        p.get("client_secret") !== SEGREDO_DO_OAUTH ||
        desafio !== pedido.desafio
      ) {
        return responder(res, 400, { error: "bad_verification_code" });
      }
      // O código vale uma vez, como no GitHub.
      codigos.delete(codigo);
      const token = aleatorio();
      tokens.set(token, pedido.conta);
      return responder(res, 200, { access_token: token, token_type: "bearer", scope: "" });
    }

    if (req.method === "GET" && url.pathname === "/user") {
      const token = req.headers.authorization?.replace(/^Bearer /, "") ?? "";
      const conta = tokens.get(token);
      if (conta === undefined) return responder(res, 401, { message: "Bad credentials" });
      tokens.delete(token);
      return responder(res, 200, { id: conta.id, login: conta.login, avatar_url: null });
    }

    return responder(res, 404, { message: "Not Found" });
  } catch {
    return responder(res, 500, { message: "erro no dublê" });
  }
});

servidor.listen(Number(values.porta), "127.0.0.1", () => {
  console.log(`dublê do GitHub em http://127.0.0.1:${values.porta}`);
});
