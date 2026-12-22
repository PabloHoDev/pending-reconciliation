import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { colunasDasAlteracoes } from "@/components/auditoria/colunas-das-alteracoes";
import { CabecalhoDaTela } from "@/components/cabecalho-da-tela";
import { TabelaPaginada } from "@/components/tabela-paginada";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { enderecoDoProtocolo, lerProtocolo, NOMES_DOS_DESTINOS } from "@/lib/auditoria";
import { NOMES_DAS_FASES } from "@/lib/filtros-do-acompanhamento";
import { formatarData, formatarMoeda } from "@/lib/formatos";
import { hrefCom, lerPaginacao, type ParametrosDaUrl } from "@/lib/paginacao";
import { consultarAlteracoes } from "@/servidor/auditoria";
import { bancoDaAplicacao } from "@/servidor/banco";
import { lerProtocoloDaCrp, type PeriodoDoProtocolo } from "@/servidor/protocolo";

export const metadata: Metadata = { title: "Protocolo" };

export const dynamic = "force-dynamic";

const texto = (valor: string | null) => valor ?? "—";

function Dado({ termo, children }: { termo: string; children: ReactNode }) {
  return (
    <div className="space-y-0.5">
      <dt className="text-xs text-muted-foreground">{termo}</dt>
      <dd className="text-sm break-words">{children}</dd>
    </div>
  );
}

/**
 * Um período do histórico (SCD2): o estado do protocolo desde o dia em que a gravação o abriu até o dia em que a
 * seguinte o fechou. O primeiro, sem execução, é o da implantação.
 */
function Periodo({ periodo, atual }: { periodo: PeriodoDoProtocolo; atual: boolean }) {
  return (
    <li className="relative border-l pb-6 pl-6 last:pb-0">
      <span
        className="absolute top-1 -left-[5px] size-2.5 rounded-full border-2 border-background bg-primary"
        aria-hidden
      />
      <p className="text-sm font-medium">
        {formatarData(periodo.de)}
        {periodo.ate === null ? " em diante" : ` até ${formatarData(periodo.ate)}`}
        {atual ? (
          <Badge variant="outline" className="ml-2">
            Atual
          </Badge>
        ) : null}
      </p>
      <p className="text-sm">
        {NOMES_DAS_FASES[periodo.fase]} · {NOMES_DOS_DESTINOS[periodo.destino] ?? periodo.destino}
      </p>
      <p className="text-xs text-muted-foreground">
        Área {texto(periodo.area)}, status {texto(periodo.status)}.{" "}
        {periodo.execucaoId === null ? (
          "Estado da implantação."
        ) : (
          <Link
            href={`/execucoes/${periodo.execucaoId}`}
            className="text-primary underline-offset-4 hover:underline"
          >
            Aberto pela gravação de {formatarData(periodo.de)}
          </Link>
        )}
      </p>
    </li>
  );
}

export default async function Protocolo({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<ParametrosDaUrl>;
}) {
  const [{ id: bruto }, parametros] = await Promise.all([params, searchParams]);
  const protocolo = lerProtocolo(decodeURIComponent(bruto));
  if (protocolo === undefined) notFound();
  const db = await bancoDaAplicacao();
  const paginacao = lerPaginacao(parametros);
  const [lido, alteracoes] = await Promise.all([
    lerProtocoloDaCrp(db, protocolo),
    consultarAlteracoes(db, { protocolo }, paginacao),
  ]);
  if (lido === undefined) notFound();
  const { ficha, periodos } = lido;
  const caminho = enderecoDoProtocolo(protocolo);

  return (
    <>
      <CabecalhoDaTela
        titulo={ficha.protocolo}
        descricao={
          <>
            {ficha.parceiro}, {ficha.praca} ({ficha.regiao}).{" "}
            <Badge variant="outline">{NOMES_DAS_FASES[ficha.fase]}</Badge>{" "}
            <Badge variant="secondary">{NOMES_DOS_DESTINOS[ficha.destino] ?? ficha.destino}</Badge>
          </>
        }
      />

      <div className="mb-8 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Dados</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
              <Dado termo="Valor">{formatarMoeda(ficha.valor)}</Dado>
              <Dado termo="Base">{ficha.base}</Dado>
              <Dado termo="Área">{texto(ficha.area)}</Dado>
              <Dado termo="Status">{texto(ficha.status)}</Dado>
              <Dado termo="Depósito">{formatarData(ficha.dataDeposito)}</Dado>
              <Dado termo="Entrada">{formatarData(ficha.dataEntrada)}</Dado>
              <Dado termo="Início">{formatarData(ficha.dataInicio)}</Dado>
              <Dado termo="Conclusão">{formatarData(ficha.dataConclusao)}</Dado>
              <Dado termo="Versão">{ficha.versao}</Dado>
            </dl>
            <dl className="mt-4 grid gap-x-4 gap-y-3 border-t pt-4 sm:grid-cols-2">
              <Dado termo="Hub: analista e estágio">
                {texto(ficha.analistaHub)} · {texto(ficha.estagioHub)}
              </Dado>
              <Dado termo="Central: analista e estágio">
                {texto(ficha.analistaCentral)} · {texto(ficha.estagioCentral)}
              </Dado>
              <Dado termo="Observação do hub">{texto(ficha.obsHub)}</Dado>
              <Dado termo="Observação da Central">{texto(ficha.obsCentral)}</Dado>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Linha do tempo das fases</CardTitle>
          </CardHeader>
          <CardContent>
            {periodos.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sem histórico gravado.</p>
            ) : (
              <ol aria-label="Períodos do protocolo, do mais antigo para o atual">
                {periodos.map((p, i) => (
                  <Periodo key={p.de} periodo={p} atual={i === periodos.length - 1} />
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Alterações</h2>
        <Link
          href={hrefCom("/auditoria", {}, { protocolo })}
          className="text-sm text-primary underline-offset-4 hover:underline"
        >
          Ver na auditoria
        </Link>
      </div>
      <p className="mb-2 max-w-prose text-sm text-muted-foreground">
        Cada estágio e cada observação das equipes, e cada campo que o motor mudou, em ordem: é a
        sequência das tratativas do protocolo.
      </p>
      <TabelaPaginada
        legenda={`Alterações de ${ficha.protocolo}, da mais recente para a mais antiga`}
        colunas={colunasDasAlteracoes({ comProtocolo: false })}
        linhas={alteracoes.linhas}
        chaveDaLinha={(a) => a.id}
        total={alteracoes.total}
        paginacao={paginacao}
        caminho={caminho}
        parametros={parametros}
        vazio="Nenhuma alteração desde a implantação."
      />
    </>
  );
}
