import type { Metadata } from "next";
import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { CabecalhoDaTela } from "@/components/cabecalho-da-tela";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { ADRS, CAMADAS, LINKS_DO_CODIGO, noRepositorio, REPOSITORIO } from "@/lib/sobre";

export const metadata: Metadata = { title: "Sobre o projeto" };

function LinkExterno({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline"
    >
      {children}
      <ExternalLink className="size-3.5" aria-hidden="true" />
      <span className="sr-only">(abre em outra aba)</span>
    </a>
  );
}

export default function Sobre() {
  return (
    <>
      <CabecalhoDaTela
        titulo="Sobre o projeto"
        descricao="Um projeto de portfólio: o motor de conciliação diária de uma distribuidora fictícia, com o banco, o gerador de dados e estas telas no mesmo repositório. As decisões estão registradas em ADRs, com as alternativas que ficaram de fora."
        acoes={<LinkExterno href={REPOSITORIO}>Código no GitHub</LinkExterno>}
      />
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <section aria-labelledby="decisoes" className="space-y-3">
          <h2 id="decisoes" className="text-lg font-semibold">
            Decisões (ADRs)
          </h2>
          <ol className="divide-y rounded-lg border">
            {ADRS.map((adr) => (
              <li key={adr.numero} className="flex gap-4 p-3">
                <span className="font-mono text-sm text-muted-foreground tabular-nums">
                  {adr.numero}
                </span>
                <div className="space-y-0.5">
                  <LinkExterno href={noRepositorio(`docs/adr/${adr.arquivo}`)}>
                    {adr.titulo}
                  </LinkExterno>
                  <p className="text-sm text-muted-foreground">{adr.resumo}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <h2 className="font-semibold leading-none">Modelo de dados</h2>
              <CardDescription>
                Um schema por camada, no caminho do dado. Cada papel do banco alcança só a sua
                parte.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="space-y-2 text-sm">
                {CAMADAS.map((c) => (
                  <div key={c.schema}>
                    <dt className="font-mono font-medium">{c.schema}</dt>
                    <dd className="text-muted-foreground">{c.papel}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-3 text-sm">
                <LinkExterno href={noRepositorio("docs/modelo-de-dados.md")}>
                  Modelo completo
                </LinkExterno>
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <h2 className="font-semibold leading-none">O código</h2>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2 text-sm">
                {LINKS_DO_CODIGO.map((l) => (
                  <li key={l.caminho}>
                    <LinkExterno href={noRepositorio(l.caminho)}>{l.titulo}</LinkExterno>
                    <p className="text-muted-foreground">{l.descricao}</p>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
