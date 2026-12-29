import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, ArrowRight } from "lucide-react";
import { CabecalhoDaTela } from "@/components/cabecalho-da-tela";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ROTEIRO } from "@/lib/sobre";
import { origemDosDados } from "@/servidor/acompanhamento";
import { bancoDaAplicacao } from "@/servidor/banco";
import { lerDiasSemGravacao } from "@/servidor/execucoes";
import { formatarData } from "@/lib/formatos";

export const metadata: Metadata = { title: "Início" };

// O dia de negócio atual muda a cada gravação.
export const dynamic = "force-dynamic";

/** As caixas do diagrama da arquitetura, no caminho do dado (o mesmo de `docs/modelo-de-dados.md`). */
const ETAPAS = [
  { nome: "ERP Orvalia", detalhe: "origem simulada, por semente", href: "/erp" },
  { nome: "Extrato EXR", detalhe: "CSV do dia, dezenas de milhares de linhas", href: "/erp" },
  { nome: "Motor diário", detalhe: "travas, matching e destinos", href: "/execucoes" },
  { nome: "CRP no Postgres", detalhe: "um destino por protocolo", href: "/acompanhamento" },
  { nome: "Painel", detalhe: "views materializadas", href: "/painel" },
] as const;

export default async function Inicio() {
  const db = await bancoDaAplicacao();
  const [origem, semGravacao] = await Promise.all([origemDosDados(db), lerDiasSemGravacao(db)]);
  // O dia recusado pelo volume que nenhuma gravação cobriu ainda: a CRP espera uma pessoa (#250).
  const esperando = semGravacao.find((d) => d.motivo === "volume" && d.cobertoPor === null);

  return (
    <>
      <CabecalhoDaTela
        titulo="Orvalia · Conciliação CRP"
        descricao="Motor de conciliação diária de repasses pendentes da Orvalia Distribuição, uma empresa fictícia. Tudo roda com dados sintéticos."
        origem={origem}
      />
      {esperando === undefined ? null : (
        <p
          className="mb-6 flex items-start gap-2 rounded-md border border-destructive/40 p-3 text-sm"
          role="status"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          <span>
            A CRP espera uma confirmação desde {formatarData(esperando.dia)}: o motor recusou o dia
            pelo volume fora do normal, e o operador confere antes de gravar. O movimento entra na
            próxima gravação.{" "}
            <Link href="/painel" className="text-primary underline-offset-4 hover:underline">
              Ver os dias sem gravação
            </Link>
          </span>
        </p>
      )}
      <div className="grid gap-6 lg:grid-cols-[2fr_3fr]">
        <Card>
          <CardHeader>
            <h2 className="font-semibold leading-none">O problema</h2>
          </CardHeader>
          <CardContent className="space-y-3 text-sm leading-relaxed">
            <p>
              A Orvalia paga parceiros logísticos por repasse, a cada protocolo de entrega. Quando
              um repasse trava, ele vai para a Central de Repasses Pendentes (CRP), onde o hub da
              região e a Central tratam o caso até ele ser pago, arquivado ou devolvido.
            </p>
            <p>
              Todo dia útil, o ERP manda um extrato com dezenas de milhares de linhas. Conferir isso
              numa planilha é lento e erra: um extrato incompleto apagaria protocolos, e um
              protocolo poderia aparecer em dois lugares. O motor concilia o dia, recusa o extrato
              suspeito e explica cada decisão.
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <h2 className="font-semibold leading-none">A arquitetura</h2>
            <CardDescription>Do sistema de origem ao painel, uma vez por dia útil.</CardDescription>
          </CardHeader>
          <CardContent>
            <ol
              aria-label="Caminho do dado"
              className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-stretch"
            >
              {ETAPAS.map((e, i) => (
                <li key={e.nome} className="flex items-center gap-2 sm:flex-1">
                  <Link
                    href={e.href}
                    className="flex-1 rounded-md border bg-muted/40 p-2 text-center text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <span className="block font-medium">{e.nome}</span>
                    <span className="block text-xs text-muted-foreground">{e.detalhe}</span>
                  </Link>
                  {i < ETAPAS.length - 1 ? (
                    <ArrowRight
                      className="size-4 shrink-0 rotate-90 text-muted-foreground sm:rotate-0"
                      aria-hidden="true"
                    />
                  ) : null}
                </li>
              ))}
            </ol>
            <p className="mt-3 text-sm text-muted-foreground">
              As equipes editam só os próprios campos, com autorização no servidor, e cada alteração
              vai para a auditoria.
            </p>
          </CardContent>
        </Card>
      </div>
      <section aria-labelledby="roteiro" className="mt-8 space-y-3">
        <h2 id="roteiro" className="text-lg font-semibold">
          Roteiro de 3 minutos
        </h2>
        <ol className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          {ROTEIRO.map((passo, i) => (
            <li key={passo.titulo}>
              <Card className="flex h-full flex-col">
                <CardHeader>
                  <CardDescription>Passo {i + 1}</CardDescription>
                  <CardTitle>{passo.titulo}</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-1 flex-col justify-between gap-3 text-sm">
                  <p>{passo.texto}</p>
                  <Button asChild variant="outline" size="sm" className="self-start">
                    <Link href={passo.href}>{passo.acao}</Link>
                  </Button>
                </CardContent>
              </Card>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
