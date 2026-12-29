import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import type { ReactNode } from "react";
import { CabecalhoDaTela } from "@/components/cabecalho-da-tela";
import {
  ListaDeDiasSemGravacao,
  NOMES_DOS_MOTIVOS,
} from "@/components/execucoes/dias-sem-gravacao";
import {
  GraficoDeBacklog,
  GraficoDeControle,
  GraficoDeThroughput,
  GraficoPorRegiao,
} from "@/components/painel/graficos";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  contar,
  formatarData,
  formatarMoeda,
  formatarNumero,
  formatarPercentual,
} from "@/lib/formatos";
import { degrausDoFunil, enderecoDaExecucao, NOMES_DAS_METRICAS } from "@/lib/painel";
import { cn } from "@/lib/utils";
import { origemDosDados } from "@/servidor/acompanhamento";
import { bancoDaAplicacao } from "@/servidor/banco";
import { lerDiasSemGravacao } from "@/servidor/execucoes";
import { consultarPainel, type DadosDoPainel } from "@/servidor/painel";

export const metadata: Metadata = { title: "Painel CRP" };

// Os números mudam a cada gravação: a página lê o banco a cada pedido, nunca no build.
export const dynamic = "force-dynamic";

function Indicador({
  titulo,
  valor,
  detalhe,
}: {
  titulo: string;
  valor: string;
  detalhe: ReactNode;
}) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardDescription>{titulo}</CardDescription>
        <CardTitle className="text-3xl">{valor}</CardTitle>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">{detalhe}</CardContent>
    </Card>
  );
}

/** Os números de um gráfico em tabela, para quem não lê o gráfico (leitor de tela, daltonismo, impressão). */
function Numeros({ colunas, linhas }: { colunas: string[]; linhas: (string | number)[][] }) {
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
        Ver os números
      </summary>
      <div className="mt-2 max-h-72 overflow-auto">
        <table className="w-full tabular-nums">
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              {colunas.map((c, i) => (
                <th
                  key={c}
                  scope="col"
                  className={cn("py-1 pr-3 font-medium", i > 0 && "text-right")}
                >
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {linhas.map((linha, n) => (
              <tr key={n} className="border-b last:border-0">
                {linha.map((celula, i) => (
                  <td key={i} className={cn("py-1 pr-3", i > 0 && "text-right")}>
                    {celula}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function Secao({
  titulo,
  descricao,
  className,
  children,
}: {
  titulo: string;
  descricao: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="text-lg">{titulo}</CardTitle>
        <CardDescription>{descricao}</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function Funil({ funil }: { funil: NonNullable<DadosDoPainel["funil"]> }) {
  const degraus = degrausDoFunil(funil.total, funil.etapas);
  const largura = (n: number) => `${funil.total > 0 ? Math.max(0.5, (n / funil.total) * 100) : 0}%`;
  return (
    <ol className="space-y-2 text-sm">
      <li>
        <div className="flex justify-between gap-2">
          <span>Linhas do extrato</span>
          <span className="tabular-nums font-medium">{formatarNumero(funil.total)}</span>
        </div>
        <div className="mt-1 h-2 rounded bg-[#257de0] dark:bg-[#338ced]" />
      </li>
      {degraus.map((d) =>
        d.resultado === "novo" ? (
          <li key={d.resultado} className="border-t pt-2">
            <div className="flex justify-between gap-2 font-medium">
              <span>{d.nome}</span>
              <span className="tabular-nums">{formatarNumero(d.linhas)}</span>
            </div>
            <div
              className="mt-1 h-2 rounded bg-[#257de0] dark:bg-[#338ced]"
              style={{ width: largura(d.linhas) }}
            />
          </li>
        ) : (
          <li key={d.resultado} className={cn(d.linhas === 0 && "text-muted-foreground")}>
            <div className="flex justify-between gap-2">
              <span>{d.nome}</span>
              <span className="tabular-nums">
                {d.linhas === 0 ? "0" : `−${formatarNumero(d.linhas)}`}
                <span className="sr-only">, seguem {formatarNumero(d.restantes)}</span>
              </span>
            </div>
            <div
              className="mt-1 h-1 rounded bg-[#84b9f3] dark:bg-[#1b64be]"
              style={{ width: largura(d.restantes) }}
              aria-hidden
            />
          </li>
        ),
      )}
    </ol>
  );
}

function Anomalias({ volume }: { volume: DadosDoPainel["volume"] }) {
  const anomalas = volume.filter((p) => p.anomalo).reverse();
  if (anomalas.length === 0) {
    return (
      <p className="mt-3 text-sm text-muted-foreground">
        Nenhuma anomalia marcada nos dias gravados.
      </p>
    );
  }
  return (
    <ul className="mt-3 space-y-1 text-sm" aria-label="Anomalias marcadas">
      {anomalas.map((p) => {
        const endereco = enderecoDaExecucao(p.execucaoId);
        const texto = `${formatarData(p.dia)} · ${NOMES_DAS_METRICAS[p.metrica]}: ${formatarNumero(p.volume)} (z = ${formatarNumero(p.score, 1)})`;
        return (
          <li key={`${p.dia}-${p.metrica}`} className="flex items-center gap-2">
            <AlertTriangle className="size-4 shrink-0 text-destructive" aria-hidden />
            <span className="sr-only">Anomalia:</span>
            {endereco === null ? (
              <span>
                {texto}{" "}
                <span className="text-muted-foreground">
                  · execução #{p.execucaoId.slice(0, 8)}
                </span>
              </span>
            ) : (
              <Link href={endereco} className="text-primary underline-offset-4 hover:underline">
                {texto}
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export default async function PaginaDoPainel() {
  const db = await bancoDaAplicacao();
  const [dados, origem, semGravacao] = await Promise.all([
    consultarPainel(db),
    origemDosDados(db),
    lerDiasSemGravacao(db),
  ]);
  const { indicadores: k } = dados;
  // No gráfico do backlog, só os dias já cobertos por uma gravação: o que ainda espera fica depois do último dia
  // gravado, onde começa a previsão.
  const lacunasDoBacklog = semGravacao
    .filter((d) => d.cobertoPor !== null)
    .map((d) => ({ dia: d.dia, motivo: NOMES_DOS_MOTIVOS[d.motivo] }));

  return (
    <>
      <CabecalhoDaTela
        titulo="Painel CRP"
        descricao="Como está o acompanhamento e como foi o último dia gravado. Os números vêm da camada analítica, atualizada a cada gravação."
        origem={origem}
      />

      {dados.pendenciaDoPainel ? (
        <p
          className="mb-4 flex items-start gap-2 rounded-md border border-destructive/40 p-3 text-sm"
          role="status"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />A última
          gravação ficou com o painel pendente (RN-10): os gráficos ainda mostram o dia anterior,
          até o painel ser refeito ou a próxima gravação recalcular tudo.
        </p>
      ) : null}

      <section aria-label="Indicadores" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Indicador
          titulo="Abertos"
          valor={formatarNumero(k.abertos)}
          detalhe={`${formatarMoeda(k.valorAberto)} no acompanhamento`}
        />
        <Indicador
          titulo="Concluídos na semana"
          valor={formatarNumero(k.concluidosNaSemana)}
          detalhe={
            k.semana === null
              ? "Nenhuma semana gravada"
              : `Semana de ${formatarData(k.semana)}, com ${contar(k.entradasNaSemana, "entrada")}`
          }
        />
        <Indicador
          titulo="Taxa de conclusão"
          valor={formatarPercentual(k.taxaDeConclusao, 0)}
          detalhe="Conclusões por entrada na semana. Acima de 100 %, o acompanhamento encolheu."
        />
        <Indicador
          titulo="Aging p50 / p90"
          valor={
            k.idadeP50 === null
              ? "—"
              : `${formatarNumero(k.idadeP50)} / ${formatarNumero(k.idadeP90)} dias`
          }
          detalhe="Idade dos abertos: metade tem até o primeiro número; nove em dez, até o segundo."
        />
      </section>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Secao
          titulo="Funil do último dia"
          descricao={
            dados.funil === null
              ? "Nenhum dia gravado ainda."
              : `${formatarData(dados.funil.dia)}: cada filtro da RN-01 tira as linhas que barrou, e o que sobra entra.`
          }
        >
          {dados.funil === null ? null : <Funil funil={dados.funil} />}
        </Secao>

        <Secao
          className="lg:col-span-2"
          titulo="Gráfico de controle do volume"
          descricao="O volume por dia útil de cada gravação contra a faixa normal das 20 anteriores (ADR-0007). Os pontos vermelhos são anomalias."
        >
          <GraficoDeControle pontos={dados.volume} />
          <Anomalias volume={dados.volume} />
          <Numeros
            colunas={["Dia", "Métrica", "Volume", "Por dia útil", "Faixa normal", "Anomalia"]}
            linhas={dados.volume.map((p) => [
              formatarData(p.dia),
              NOMES_DAS_METRICAS[p.metrica],
              formatarNumero(p.volume),
              formatarNumero(p.porDiaUtil, 1),
              p.limiteInferior === null || p.limiteSuperior === null
                ? "—"
                : `${formatarNumero(p.limiteInferior, 1)} a ${formatarNumero(p.limiteSuperior, 1)}`,
              p.anomalo ? `sim, z = ${formatarNumero(p.score, 1)}` : "não",
            ])}
          />
        </Secao>

        <Secao
          titulo="Backlog por região"
          descricao="Protocolos no acompanhamento no fim do último dia gravado."
        >
          <GraficoPorRegiao regioes={dados.backlogPorRegiao} />
          <Numeros
            colunas={["Região", "Protocolos"]}
            linhas={dados.backlogPorRegiao.map((r) => [r.regiao, formatarNumero(r.abertos)])}
          />
        </Secao>

        <Secao
          titulo="Throughput semanal"
          descricao="Entradas e conclusões por semana gravada, de segunda a domingo."
        >
          <GraficoDeThroughput semanas={dados.throughput} />
          <Numeros
            colunas={["Semana de", "Entradas", "Conclusões"]}
            linhas={dados.throughput.map((s) => [
              formatarData(s.semana),
              formatarNumero(s.entradas),
              formatarNumero(s.conclusoes),
            ])}
          />
        </Secao>

        <Secao
          titulo="Previsão de backlog"
          descricao={
            dados.previsao.pontos.length === 0
              ? "A previsão aparece depois de algumas gravações, quando há histórico para medir o erro (ADR-0010)."
              : `Os próximos ${dados.previsao.pontos.length} dias úteis pelo modelo ${dados.previsao.modelo ?? ""}, com o erro médio medido em cada horizonte (ADR-0010).`
          }
        >
          <GraficoDeBacklog
            backlog={dados.backlog}
            previsao={dados.previsao.pontos}
            semGravacao={lacunasDoBacklog}
          />
          <Numeros
            colunas={["Dia", "No acompanhamento", "Previsto", "Erro médio"]}
            linhas={[
              ...[
                ...dados.backlog.map((p) => ({ dia: p.dia, texto: formatarNumero(p.abertos) })),
                ...lacunasDoBacklog.map((d) => ({
                  dia: d.dia,
                  texto: `sem gravação (${d.motivo})`,
                })),
              ]
                .sort((a, b) => a.dia.localeCompare(b.dia))
                .map((p) => [formatarData(p.dia), p.texto, "—", "—"]),
              ...dados.previsao.pontos.map((p) => [
                formatarData(p.dia),
                "—",
                formatarNumero(p.previsto, 1),
                formatarNumero(p.erroMedio, 1),
              ]),
            ]}
          />
        </Secao>

        <Secao
          className="lg:col-span-3"
          titulo="Dias úteis sem gravação"
          descricao="O motor recusa o extrato suspeito e o volume fora do normal sem confirmação. Nada se perde: o extrato seguinte traz o movimento, mas o dia fica sem a própria foto no painel (#250)."
        >
          <ListaDeDiasSemGravacao dias={semGravacao} />
        </Secao>
      </div>
    </>
  );
}
