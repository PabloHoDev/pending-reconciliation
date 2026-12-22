import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, Download } from "lucide-react";
import { CabecalhoDaTela } from "@/components/cabecalho-da-tela";
import { TabelaPaginada, type Coluna } from "@/components/tabela-paginada";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Celula } from "@/lib/exportacao";
import { enderecoDoProtocolo, lerProtocolo } from "@/lib/auditoria";
import {
  ABAS_DA_EXECUCAO,
  type AbaDaExecucao,
  contagemDaAba,
  lerAba,
  lerIdDaExecucao,
  NOMES_DAS_ABAS,
  NOMES_DAS_SITUACOES,
  NOMES_DOS_MODOS,
} from "@/lib/execucoes";
import {
  formatarData,
  formatarDataHora,
  formatarDuracao,
  formatarMoeda,
  formatarNumero,
} from "@/lib/formatos";
import { hrefCom, lerPaginacao, lerParametro, type ParametrosDaUrl } from "@/lib/paginacao";
import { cn } from "@/lib/utils";
import { bancoDaAplicacao } from "@/servidor/banco";
import { consultarAba, lerExecucao, type ColunaDaAba } from "@/servidor/execucoes";

export const metadata: Metadata = { title: "Execução do dia" };

export const dynamic = "force-dynamic";

/** As abas em que todo protocolo está na CRP: a célula leva à tela dele (#130). */
const ABAS_COM_PROTOCOLO_NA_CRP: readonly AbaDaExecucao[] = [
  "novos",
  "atualizacoes",
  "conclusao",
  "arquivo",
  "devolucao",
  "quebras",
];

function valorDaCelula(coluna: ColunaDaAba, valor: Celula, comLink: boolean) {
  if (valor === null) return "—";
  if (typeof valor === "number") {
    return coluna.chave === "valor" ? formatarMoeda(valor) : formatarNumero(valor);
  }
  if (coluna.chave !== "protocolo") return valor;
  const protocolo = comLink ? lerProtocolo(valor) : undefined;
  return protocolo === undefined ? (
    <span className="whitespace-nowrap">{valor}</span>
  ) : (
    <Link
      href={enderecoDoProtocolo(protocolo)}
      className="whitespace-nowrap text-primary underline-offset-4 hover:underline"
    >
      {valor}
    </Link>
  );
}

export default async function ExecucaoDoDia({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<ParametrosDaUrl>;
}) {
  const [{ id: bruto }, parametros] = await Promise.all([params, searchParams]);
  const id = lerIdDaExecucao(bruto);
  if (id === undefined) notFound();
  const db = await bancoDaAplicacao();
  const execucao = await lerExecucao(db, id);
  if (execucao === undefined) notFound();

  const aba = lerAba(lerParametro(parametros, "aba"));
  const paginacao = lerPaginacao(parametros);
  const conteudo = await consultarAba(db, execucao, aba, paginacao);
  const caminho = `/execucoes/${execucao.id}`;
  // O novo da simulação ainda não nasceu na CRP: não tem tela.
  const comLink =
    ABAS_COM_PROTOCOLO_NA_CRP.includes(aba) && !(execucao.modo === "simulacao" && aba === "novos");
  const colunas: Coluna<{ n: number; celulas: Celula[] }>[] = conteudo.colunas.map((c, i) => ({
    chave: c.chave,
    titulo: c.titulo,
    numerica: c.numerica === true,
    celula: (linha) => valorDaCelula(c, linha.celulas[i] ?? null, comLink),
  }));
  const recusada = execucao.situacao === "recusada" || execucao.situacao === "erro";

  return (
    <>
      <CabecalhoDaTela
        titulo={`Execução de ${formatarData(execucao.dia)}`}
        descricao={
          <>
            {NOMES_DOS_MODOS[execucao.modo]} iniciada em {formatarDataHora(execucao.iniciadaEm)}, em{" "}
            {formatarDuracao(execucao.duracaoMs)}. Motor {execucao.versaoMotor}, regras{" "}
            {execucao.versaoRegras}.{" "}
            <Badge variant={recusada ? "destructive" : "outline"}>
              {NOMES_DAS_SITUACOES[execucao.situacao]}
            </Badge>
          </>
        }
        acoes={
          <Button asChild variant="outline" size="sm">
            <a href={`${caminho}/download`} download>
              <Download aria-hidden />
              Planilha .xlsx
            </a>
          </Button>
        }
      />

      {lerParametro(parametros, "cache") === "1" && execucao.modo === "simulacao" ? (
        <p className="mb-4 rounded-md border p-3 text-sm" role="status">
          A mesma simulação, sem edição nova desde então: este é o resultado guardado, sem rodar o
          motor de novo.
        </p>
      ) : null}

      {execucao.mensagem ? (
        <p
          className="mb-4 flex items-start gap-2 rounded-md border border-destructive/40 p-3 text-sm"
          role="status"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          {execucao.mensagem}
        </p>
      ) : null}

      <nav aria-label="Abas da conferência" className="mb-4 flex flex-wrap gap-1 border-b pb-2">
        {ABAS_DA_EXECUCAO.map((a) => {
          const n = contagemDaAba(a, execucao.contagens, execucao.funil);
          return (
            <Link
              key={a}
              href={hrefCom(caminho, {}, { aba: a })}
              aria-current={a === aba ? "page" : undefined}
              className={cn(
                "rounded-md px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground",
                "aria-[current=page]:bg-accent aria-[current=page]:font-medium aria-[current=page]:text-foreground",
              )}
            >
              {NOMES_DAS_ABAS[a]}
              {n === undefined ? null : (
                <span className="ml-1 text-xs tabular-nums">({formatarNumero(n)})</span>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{NOMES_DAS_ABAS[aba]}</h2>
        <a
          href={hrefCom(`${caminho}/download`, {}, { formato: "csv", aba })}
          download
          className="inline-flex items-center gap-1 text-sm text-primary underline-offset-4 hover:underline"
        >
          <Download className="size-4" aria-hidden />
          CSV desta aba
        </a>
      </div>

      {conteudo.indisponivel ? (
        <p className="mb-4 text-sm text-muted-foreground" role="note">
          {conteudo.indisponivel}
        </p>
      ) : null}

      <TabelaPaginada
        legenda={`${NOMES_DAS_ABAS[aba]} da execução de ${formatarData(execucao.dia)}`}
        colunas={colunas}
        linhas={conteudo.linhas.map((celulas, n) => ({ n, celulas }))}
        chaveDaLinha={(l) => l.n}
        total={conteudo.total}
        paginacao={paginacao}
        caminho={caminho}
        parametros={parametros}
        vazio="Nada nesta aba."
      />
    </>
  );
}
