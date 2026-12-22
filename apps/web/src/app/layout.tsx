import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { VERSAO_REGRAS } from "@orvalia/engine";
import { IndicadorDePersona } from "@/components/indicador-de-persona";
import { Navegacao } from "@/components/navegacao";
import { AlternarTema, ProvedorDeTema } from "@/components/tema";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Orvalia · Conciliação CRP", template: "%s · Orvalia CRP" },
  description:
    "Motor de conciliação diária de repasses pendentes da Orvalia Distribuição (dados sintéticos).",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // O nonce da CSP desta requisição (proxy.ts), para o script do tema rodar antes da hidratação. Ler o cabeçalho
  // também deixa toda página dinâmica: página estática não tem requisição, nem nonce.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    // O next-themes muda a classe do <html> antes da hidratação.
    <html lang="pt-BR" suppressHydrationWarning>
      <body className="min-h-dvh">
        <ProvedorDeTema nonce={nonce}>
          <a
            href="#conteudo"
            className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:ring-2 focus:ring-ring"
          >
            Pular para o conteúdo
          </a>
          <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
              <Link href="/" className="font-semibold tracking-tight">
                Orvalia <span className="text-muted-foreground">· CRP</span>
              </Link>
              <div className="flex-1">
                <Navegacao />
              </div>
              <div className="flex items-center gap-2">
                <IndicadorDePersona />
                <AlternarTema />
              </div>
            </div>
          </header>
          <main id="conteudo" className="mx-auto max-w-7xl px-4 py-8">
            {children}
          </main>
          <footer className="mx-auto max-w-7xl px-4 pb-8 text-sm text-muted-foreground">
            Empresa fictícia, dados sintéticos. Regras do motor: versão {VERSAO_REGRAS}.
          </footer>
        </ProvedorDeTema>
      </body>
    </html>
  );
}
