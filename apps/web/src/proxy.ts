import { NextResponse, type NextRequest } from "next/server";
import { gerarNonce, politicaDeConteudo } from "@/lib/seguranca";

/**
 * CSP com nonce por requisição (ADR-0004, item 6). O nonce vai na política do pedido, que o Next lê para marcar os
 * próprios scripts, e em `x-nonce`, para o layout passar aos scripts que a aplicação injeta (o do tema). A mesma
 * política vai na resposta.
 */
export function proxy(pedido: NextRequest) {
  const nonce = gerarNonce();
  const politica = politicaDeConteudo(nonce, process.env.NODE_ENV === "development");

  const cabecalhos = new Headers(pedido.headers);
  cabecalhos.set("x-nonce", nonce);
  cabecalhos.set("Content-Security-Policy", politica);

  const resposta = NextResponse.next({ request: { headers: cabecalhos } });
  resposta.headers.set("Content-Security-Policy", politica);
  return resposta;
}

export const config = {
  matcher: [
    {
      // Arquivos estáticos não executam nada: ficam só com os cabeçalhos fixos do next.config.ts.
      source: "/((?!_next/static|_next/image|favicon.ico).*)",
      // O prefetch do next/link não renderiza a página: não precisa de nonce.
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
