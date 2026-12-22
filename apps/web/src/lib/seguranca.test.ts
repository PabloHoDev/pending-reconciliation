import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import configDoNext from "../../next.config.ts";
import { config as configDoProxy, proxy } from "../proxy.ts";
import { CABECALHOS_FIXOS, gerarNonce, politicaDeConteudo } from "./seguranca.ts";

/** A política como mapa `diretiva → fontes`, para conferir diretiva por diretiva. */
function diretivas(politica: string): Record<string, string[]> {
  return Object.fromEntries(
    politica.split("; ").map((d) => {
      const [nome, ...fontes] = d.split(" ");
      return [nome!, fontes];
    }),
  );
}

describe("Content-Security-Policy (ADR-0004, item 6)", () => {
  const politica = diretivas(politicaDeConteudo("abc123=="));

  it("script só da própria origem com o nonce da requisição, sem eval nem inline em produção", () => {
    expect(politica["script-src"]).toEqual(["'self'", "'nonce-abc123=='", "'strict-dynamic'"]);
    expect(politica["script-src"]).not.toContain("'unsafe-inline'");
  });

  it("'unsafe-eval' só em desenvolvimento", () => {
    expect(diretivas(politicaDeConteudo("n", true))["script-src"]).toContain("'unsafe-eval'");
  });

  it("estilo inline é a única exceção, e sem nonce (que anularia o 'unsafe-inline')", () => {
    expect(politica["style-src"]).toEqual(["'self'", "'unsafe-inline'"]);
  });

  it("as diretivas do ADR-0004", () => {
    expect(politica).toMatchObject({
      "default-src": ["'self'"],
      "img-src": ["'self'", "data:", "blob:", "https://avatars.githubusercontent.com"],
      "object-src": ["'none'"],
      "base-uri": ["'self'"],
      "form-action": ["'self'", "https://github.com"],
      "frame-ancestors": ["'none'"],
    });
  });

  it("nonce novo a cada requisição, com 128 bits em base64", () => {
    const nonces = new Set(Array.from({ length: 200 }, gerarNonce));
    expect(nonces.size).toBe(200);
    for (const n of nonces) {
      expect(n).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    }
  });
});

describe("cabeçalhos numa resposta da aplicação", () => {
  it("o proxy põe a CSP com o nonce na resposta e passa o mesmo nonce ao Next pelo pedido", () => {
    const resposta = proxy(new NextRequest("http://localhost/acompanhamento"));
    const csp = resposta.headers.get("content-security-policy");
    const nonce = /'nonce-([^']+)'/.exec(csp ?? "")?.[1];
    expect(nonce).toBeDefined();
    // O Next repassa os cabeçalhos do pedido reescrito com este prefixo.
    expect(resposta.headers.get("x-middleware-request-x-nonce")).toBe(nonce);
    expect(resposta.headers.get("x-middleware-request-content-security-policy")).toBe(csp);
  });

  it("duas requisições, dois nonces", () => {
    const csp = () =>
      proxy(new NextRequest("http://localhost/")).headers.get("content-security-policy");
    expect(csp()).not.toBe(csp());
  });

  it("o proxy cobre as páginas e deixa de fora os arquivos estáticos e o prefetch", () => {
    const [regra] = configDoProxy.matcher;
    const padrao = new RegExp(`^${regra!.source}$`);
    expect(padrao.test("/")).toBe(true);
    expect(padrao.test("/execucoes/simular")).toBe(true);
    expect(padrao.test("/_next/static/chunks/app.js")).toBe(false);
    expect(regra!.missing.map((m) => m.key)).toEqual(["next-router-prefetch", "purpose"]);
  });

  it("toda resposta leva os cabeçalhos fixos, e o Next não se anuncia", async () => {
    expect(configDoNext.poweredByHeader).toBe(false);
    const regras = await configDoNext.headers!();
    expect(regras).toEqual([{ source: "/:path*", headers: CABECALHOS_FIXOS }]);
    const valor = (nome: string) => CABECALHOS_FIXOS.find((c) => c.key === nome)?.value;
    expect(valor("X-Content-Type-Options")).toBe("nosniff");
    expect(valor("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(valor("Permissions-Policy")).toMatch(/camera=\(\).*microphone=\(\).*geolocation=\(\)/);
  });
});
