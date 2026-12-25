import type { NextConfig } from "next";
import { CABECALHOS_FIXOS } from "./src/lib/seguranca.ts";

const config: NextConfig = {
  // Os pacotes do monorepo são consumidos direto do código-fonte TypeScript, sem build próprio.
  transpilePackages: ["@orvalia/engine", "@orvalia/db"],
  // Sem arquivos de instrução para ferramentas gerados pelo `next dev`.
  agentRules: false,
  experimental: {
    // Nem o AGENTS.md com instruções de upgrade (#181): as versões novas chegam pelo Dependabot.
    agentUpgrade: false,
  },
  // Sem o cabeçalho que anuncia o framework (ADR-0004, item 6).
  poweredByHeader: false,
  // Os cabeçalhos de segurança fixos em toda resposta; a CSP, que muda a cada requisição, vem do proxy.ts.
  async headers() {
    return [{ source: "/:path*", headers: [...CABECALHOS_FIXOS] }];
  },
};

export default config;
