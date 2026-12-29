import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { CabecalhoDaTela } from "@/components/cabecalho-da-tela";
import { ListaDeDiasSemGravacao } from "@/components/execucoes/dias-sem-gravacao";
import { TabelaPaginada, type Coluna } from "@/components/tabela-paginada";
import { Badge } from "@/components/ui/badge";
import { formatarData, formatarDuracao, formatarNumero } from "@/lib/formatos";
import { NOMES_DAS_SITUACOES, NOMES_DOS_MODOS } from "@/lib/execucoes";
import { lerPaginacao, type ParametrosDaUrl } from "@/lib/paginacao";
import { origemDosDados } from "@/servidor/acompanhamento";
import { bancoDaAplicacao } from "@/servidor/banco";
import { lerDiasSemGravacao, listarExecucoes, type ResumoDaExecucao } from "@/servidor/execucoes";

export const metadata: Metadata = { title: "Execuções" };

// O histórico muda a cada execução: a página lê o banco a cada pedido, nunca no build.
export const dynamic = "force-dynamic";

const CAMINHO = "/execucoes";

const VARIANTE: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  gravada: "default",
  gravada_com_pendencia_painel: "secondary",
  simulada: "outline",
  recusada: "destructive",
  erro: "destructive",
  em_andamento: "secondary",
};

const contagem = (e: ResumoDaExecucao, chave: string) => formatarNumero(e.contagens[chave]);

const COLUNAS: Coluna<ResumoDaExecucao>[] = [
  {
    chave: "dia",
    titulo: "Dia",
    celula: (e) => (
      <Link
        href={`${CAMINHO}/${e.id}`}
        className="font-medium text-primary underline-offset-4 hover:underline"
      >
        {formatarData(e.dia)}
      </Link>
    ),
  },
  { chave: "modo", titulo: "Modo", celula: (e) => NOMES_DOS_MODOS[e.modo] },
  {
    chave: "situacao",
    titulo: "Situação",
    celula: (e) => (
      <Badge variant={VARIANTE[e.situacao] ?? "outline"}>{NOMES_DAS_SITUACOES[e.situacao]}</Badge>
    ),
  },
  { chave: "novos", titulo: "Novos", numerica: true, celula: (e) => contagem(e, "novos") },
  {
    chave: "atualizados",
    titulo: "Atualizados",
    numerica: true,
    celula: (e) => contagem(e, "estados_atualizados"),
  },
  {
    chave: "concluidos",
    titulo: "Concluídos",
    numerica: true,
    celula: (e) => contagem(e, "estados_concluidos"),
  },
  {
    chave: "devolucao",
    titulo: "Devolução",
    numerica: true,
    celula: (e) => contagem(e, "estados_para_devolucao"),
  },
  {
    chave: "score",
    titulo: "|z| máx.",
    numerica: true,
    celula: (e) => (
      <span className="inline-flex items-center justify-end gap-1">
        {e.anomala ? (
          <>
            <AlertTriangle className="size-3.5 text-destructive" aria-hidden />
            <span className="sr-only">Anomalia: </span>
          </>
        ) : null}
        {formatarNumero(e.scoreMaximo, 1)}
      </span>
    ),
  },
  { chave: "tentativas", titulo: "Tentativas", numerica: true, celula: (e) => e.tentativas },
  {
    chave: "duracao",
    titulo: "Duração",
    numerica: true,
    celula: (e) => formatarDuracao(e.duracaoMs),
  },
  {
    chave: "hash",
    titulo: "SHA-256 do extrato",
    celula: (e) =>
      e.extratoSha256 === null ? (
        "—"
      ) : (
        <code className="text-xs" title={e.extratoSha256}>
          {e.extratoSha256.slice(0, 12)}…
        </code>
      ),
  },
  { chave: "regras", titulo: "Regras", celula: (e) => e.versaoRegras },
];

export default async function Execucoes({
  searchParams,
}: {
  searchParams: Promise<ParametrosDaUrl>;
}) {
  const parametros = await searchParams;
  const paginacao = lerPaginacao(parametros);
  const db = await bancoDaAplicacao();
  const [pagina, origem, semGravacao] = await Promise.all([
    listarExecucoes(db, paginacao),
    origemDosDados(db),
    lerDiasSemGravacao(db),
  ]);

  return (
    <>
      <CabecalhoDaTela
        titulo="Execuções"
        descricao="Cada vez que o motor rodou: gravação ou simulação, a situação, o que contou, o hash do extrato e o tempo. Abra uma execução para a conferência do dia."
        origem={origem}
      />
      {semGravacao.length === 0 ? null : (
        <details className="mb-4 rounded-md border p-3 text-sm">
          <summary className="cursor-pointer font-medium">
            {semGravacao.length === 1
              ? "1 dia útil sem gravação"
              : `${formatarNumero(semGravacao.length)} dias úteis sem gravação`}
            , com o motivo e a gravação que trouxe o movimento
          </summary>
          <div className="mt-3">
            <ListaDeDiasSemGravacao dias={semGravacao} />
          </div>
        </details>
      )}
      <TabelaPaginada
        legenda="Execuções do motor, da mais recente para a mais antiga"
        colunas={COLUNAS}
        linhas={pagina.linhas}
        chaveDaLinha={(e) => e.id}
        total={pagina.total}
        paginacao={paginacao}
        caminho={CAMINHO}
        parametros={parametros}
        vazio="Nenhuma execução ainda: rode o motor."
      />
    </>
  );
}
