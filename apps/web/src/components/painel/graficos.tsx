"use client";

import { BarChart, LineChart, ScatterChart } from "echarts/charts";
import { GridComponent, LegendComponent, TooltipComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { SVGRenderer } from "echarts/renderers";
import type { MetricaDeVolume } from "@orvalia/engine";
import { useTheme } from "next-themes";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { formatarData, formatarNumero } from "@/lib/formatos";
import { enderecoDaExecucao, NOMES_DAS_METRICAS } from "@/lib/painel";
import { cn } from "@/lib/utils";
import type {
  PontoDeBacklog,
  PontoDeVolume,
  PontoPrevisto,
  SemanaDeThroughput,
} from "@/servidor/painel";

echarts.use([
  BarChart,
  LineChart,
  ScatterChart,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  SVGRenderer,
]);

type Opcoes = echarts.EChartsCoreOption;

/**
 * As cores dos gráficos, uma tabela por tema (validadas contra a superfície do cartão: branco no claro, o slate-900
 * no escuro). Azul e laranja identificam séries; o vermelho é só o estado "anomalia", sempre com rótulo e legenda.
 */
const CORES = {
  light: {
    serie1: "#257de0",
    serie2: "#f47230",
    anomalia: "#dc3c3d",
    faixa: "rgba(37, 125, 224, 0.12)",
    referencia: "#666666",
    texto: "#666666",
    grade: "#e7e7e7",
    eixo: "#c2c2c2",
    dica: "#ffffff",
    dicaTexto: "#191919",
  },
  dark: {
    serie1: "#338ced",
    serie2: "#e76624",
    anomalia: "#eb6263",
    faixa: "rgba(51, 140, 237, 0.18)",
    referencia: "#9c9c9c",
    texto: "#9c9c9c",
    grade: "#303030",
    eixo: "#474747",
    dica: "#1e293b",
    dicaTexto: "#efefef",
  },
} as const;

type Paleta = (typeof CORES)[keyof typeof CORES];

function usePaleta(): Paleta {
  const { resolvedTheme } = useTheme();
  return resolvedTheme === "dark" ? CORES.dark : CORES.light;
}

const diaCurto = (dia: string) => formatarData(dia).slice(0, 5);

function base(paleta: Paleta): Opcoes {
  return {
    animation: false,
    textStyle: {
      fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif",
      color: paleta.texto,
    },
    grid: { left: 8, right: 16, top: 36, bottom: 8, containLabel: true },
    tooltip: {
      trigger: "axis",
      backgroundColor: paleta.dica,
      borderColor: paleta.eixo,
      textStyle: { color: paleta.dicaTexto, fontSize: 12 },
      axisPointer: { type: "line", lineStyle: { color: paleta.eixo } },
      valueFormatter: (v: unknown) => (typeof v === "number" ? formatarNumero(v) : "—"),
    },
    legend: { top: 0, left: 0, textStyle: { color: paleta.texto }, itemWidth: 14, itemHeight: 8 },
  };
}

function eixoX(paleta: Paleta, dados: string[]) {
  return {
    type: "category",
    data: dados,
    axisLine: { lineStyle: { color: paleta.eixo } },
    axisTick: { show: false },
    axisLabel: { color: paleta.texto, hideOverlap: true },
  };
}

function eixoY(paleta: Paleta) {
  return {
    type: "value",
    splitLine: { lineStyle: { color: paleta.grade } },
    axisLabel: { color: paleta.texto, formatter: (v: number) => formatarNumero(v) },
  };
}

/** Um gráfico ECharts em SVG, que acompanha a largura do cartão e o tema. */
function Grafico({
  opcoes,
  rotulo,
  altura = 280,
  aoClicar,
}: {
  opcoes: Opcoes;
  rotulo: string;
  altura?: number;
  aoClicar?: (params: { seriesId?: string; dataIndex: number }) => void;
}) {
  const elemento = useRef<HTMLDivElement>(null);
  const grafico = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (elemento.current === null) return;
    const instancia = echarts.init(elemento.current, null, { renderer: "svg" });
    grafico.current = instancia;
    const observador = new ResizeObserver(() => instancia.resize());
    observador.observe(elemento.current);
    return () => {
      observador.disconnect();
      instancia.dispose();
      grafico.current = null;
    };
  }, []);

  useEffect(() => {
    grafico.current?.setOption(opcoes, true);
  }, [opcoes]);

  useEffect(() => {
    const instancia = grafico.current;
    if (instancia === null || aoClicar === undefined) return;
    const ouvir = (params: unknown) => aoClicar(params as { seriesId?: string; dataIndex: number });
    instancia.on("click", ouvir);
    return () => {
      instancia.off("click", ouvir);
    };
  }, [aoClicar]);

  return (
    <div
      ref={elemento}
      role="img"
      aria-label={rotulo}
      style={{ height: altura }}
      className="w-full"
    />
  );
}

const METRICAS = Object.keys(NOMES_DAS_METRICAS) as MetricaDeVolume[];

/**
 * Gráfico de controle do volume por dia útil (ADR-0007): a linha do dia, a mediana da janela e a faixa normal que o
 * motor calculou, com as anomalias marcadas. Clicar numa anomalia abre a execução do dia, quando a tela existir.
 */
export function GraficoDeControle({ pontos }: { pontos: PontoDeVolume[] }) {
  const paleta = usePaleta();
  const router = useRouter();
  const [metrica, setMetrica] = useState<MetricaDeVolume>("novos");
  const serie = pontos.filter((p) => p.metrica === metrica);
  const dias = serie.map((p) => p.dia);

  const opcoes: Opcoes = {
    ...base(paleta),
    xAxis: eixoX(paleta, dias.map(diaCurto)),
    // Volume não fica negativo: a faixa desenhada começa no zero, mesmo quando a conta dá um piso abaixo dele.
    yAxis: { ...eixoY(paleta), min: 0 },
    tooltip: {
      ...(base(paleta).tooltip as object),
      formatter: (itens: { dataIndex: number }[]) => {
        const p = serie[itens[0]?.dataIndex ?? 0];
        if (p === undefined) return "";
        const faixa =
          p.limiteInferior === null || p.limiteSuperior === null
            ? "sem histórico para a faixa"
            : `faixa normal ${formatarNumero(p.limiteInferior, 1)} a ${formatarNumero(p.limiteSuperior, 1)}`;
        return [
          `<strong>${formatarData(p.dia)}</strong>`,
          `${NOMES_DAS_METRICAS[metrica]}: ${formatarNumero(p.volume)} (${formatarNumero(p.porDiaUtil, 1)} por dia útil)`,
          faixa,
          p.anomalo ? `<strong>Anomalia</strong>, z = ${formatarNumero(p.score, 1)}` : "",
        ]
          .filter(Boolean)
          .join("<br/>");
      },
    },
    series: [
      {
        id: "piso",
        type: "line",
        stack: "faixa",
        data: serie.map((p) => (p.limiteInferior === null ? null : Math.max(0, p.limiteInferior))),
        symbol: "none",
        lineStyle: { opacity: 0 },
        silent: true,
      },
      {
        id: "faixa",
        name: "Faixa normal",
        type: "line",
        stack: "faixa",
        data: serie.map((p) =>
          p.limiteInferior === null || p.limiteSuperior === null
            ? null
            : Math.max(0, p.limiteSuperior - Math.max(0, p.limiteInferior)),
        ),
        symbol: "none",
        lineStyle: { opacity: 0 },
        areaStyle: { color: paleta.faixa },
        itemStyle: { color: paleta.faixa },
        silent: true,
      },
      {
        id: "mediana",
        name: "Mediana",
        type: "line",
        data: serie.map((p) => p.mediana),
        symbol: "none",
        lineStyle: { color: paleta.referencia, width: 1, type: "dashed" },
        itemStyle: { color: paleta.referencia },
      },
      {
        id: "volume",
        name: "Por dia útil",
        type: "line",
        data: serie.map((p) => p.porDiaUtil),
        symbol: "circle",
        symbolSize: 6,
        lineStyle: { color: paleta.serie1, width: 2 },
        itemStyle: { color: paleta.serie1 },
      },
      {
        id: "anomalias",
        name: "Anomalia",
        type: "scatter",
        data: serie.map((p) => (p.anomalo ? p.porDiaUtil : null)),
        symbolSize: 14,
        itemStyle: { color: paleta.anomalia, borderColor: paleta.dica, borderWidth: 2 },
        cursor: "pointer",
        z: 10,
      },
    ],
  };

  return (
    <div className="space-y-3">
      <div
        className="flex flex-wrap gap-1"
        role="group"
        aria-label="Métrica do gráfico de controle"
      >
        {METRICAS.map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={m === metrica}
            onClick={() => setMetrica(m)}
            className={cn(
              "rounded-md border px-2.5 py-1 text-sm transition-colors",
              m === metrica
                ? "border-primary bg-primary text-primary-foreground"
                : "hover:bg-accent hover:text-accent-foreground",
            )}
          >
            {NOMES_DAS_METRICAS[m]}
          </button>
        ))}
      </div>
      <Grafico
        opcoes={opcoes}
        rotulo={`Gráfico de controle de ${NOMES_DAS_METRICAS[metrica].toLowerCase()} por dia útil, com a faixa normal e as anomalias marcadas`}
        aoClicar={({ seriesId, dataIndex }) => {
          const p = serie[dataIndex];
          if (seriesId !== "anomalias" || p === undefined) return;
          const endereco = enderecoDaExecucao(p.execucaoId);
          if (endereco !== null) router.push(endereco);
        }}
      />
    </div>
  );
}

/** Entradas e conclusões por semana gravada (barras lado a lado, sem empilhar: são duas medidas, não partes). */
export function GraficoDeThroughput({ semanas }: { semanas: SemanaDeThroughput[] }) {
  const paleta = usePaleta();
  const opcoes: Opcoes = {
    ...base(paleta),
    xAxis: eixoX(
      paleta,
      semanas.map((s) => diaCurto(s.semana)),
    ),
    yAxis: eixoY(paleta),
    series: [
      {
        name: "Entradas",
        type: "bar",
        data: semanas.map((s) => s.entradas),
        itemStyle: { color: paleta.serie1, borderRadius: [4, 4, 0, 0] },
        barGap: "10%",
        barMaxWidth: 18,
      },
      {
        name: "Conclusões",
        type: "bar",
        data: semanas.map((s) => s.conclusoes),
        itemStyle: { color: paleta.serie2, borderRadius: [4, 4, 0, 0] },
        barMaxWidth: 18,
      },
    ],
  };
  return (
    <Grafico opcoes={opcoes} rotulo="Entradas e conclusões por semana, em barras lado a lado" />
  );
}

/**
 * O total no acompanhamento ao fim de cada dia gravado e a previsão da última gravação, com o erro medido. O dia útil
 * sem gravação (#250) entra no eixo sem valor: a linha se interrompe nele, em vez de inventar a foto que falta.
 */
export function GraficoDeBacklog({
  backlog: gravados,
  previsao,
  semGravacao = [],
}: {
  backlog: PontoDeBacklog[];
  previsao: PontoPrevisto[];
  semGravacao?: { dia: string; motivo: string }[];
}) {
  const paleta = usePaleta();
  const lacunas = new Map(semGravacao.map((d) => [d.dia, d.motivo]));
  const backlog: { dia: string; abertos: number | null }[] = [
    ...gravados,
    ...semGravacao.map((d) => ({ dia: d.dia, abertos: null })),
  ].sort((a, b) => a.dia.localeCompare(b.dia));
  const dias = [...backlog.map((p) => p.dia), ...previsao.map((p) => p.dia)];
  const vazio = (n: number) => Array.from({ length: n }, () => null);
  const ultimo = backlog.at(-1);
  // A previsão parte do último valor real, para a linha tracejada continuar a cheia.
  const previstos = [
    ...vazio(Math.max(0, backlog.length - 1)),
    ...(ultimo === undefined ? [] : [ultimo.abertos]),
    ...previsao.map((p) => p.previsto),
  ];
  const piso = [
    ...vazio(backlog.length),
    ...previsao.map((p) => (p.erroMedio === null ? null : p.previsto - p.erroMedio)),
  ];
  const faixa = [
    ...vazio(backlog.length),
    ...previsao.map((p) => (p.erroMedio === null ? null : 2 * p.erroMedio)),
  ];

  const opcoes: Opcoes = {
    ...base(paleta),
    xAxis: eixoX(paleta, dias.map(diaCurto)),
    yAxis: { ...eixoY(paleta), scale: true },
    tooltip: {
      ...(base(paleta).tooltip as object),
      formatter: (itens: { dataIndex: number }[]) => {
        const i = itens[0]?.dataIndex ?? 0;
        const real = backlog[i];
        if (real !== undefined) {
          const valor =
            real.abertos === null
              ? `Sem gravação (${lacunas.get(real.dia) ?? ""}): sem foto do dia`
              : `No acompanhamento: ${formatarNumero(real.abertos)}`;
          return `<strong>${formatarData(real.dia)}</strong><br/>${valor}`;
        }
        const p = previsao[i - backlog.length];
        if (p === undefined) return "";
        const erro =
          p.erroMedio === null ? "" : ` (erro médio ± ${formatarNumero(p.erroMedio, 1)})`;
        return `<strong>${formatarData(p.dia)}</strong><br/>Previsão a ${p.horizonte === 1 ? "1 dia útil" : `${p.horizonte} dias úteis`}: ${formatarNumero(p.previsto, 1)}${erro}`;
      },
    },
    series: [
      {
        type: "line",
        stack: "erro",
        data: piso,
        symbol: "none",
        lineStyle: { opacity: 0 },
        silent: true,
      },
      {
        name: "Erro médio",
        type: "line",
        stack: "erro",
        data: faixa,
        symbol: "none",
        lineStyle: { opacity: 0 },
        areaStyle: { color: paleta.faixa },
        itemStyle: { color: paleta.faixa },
        silent: true,
      },
      {
        name: "No acompanhamento",
        type: "line",
        data: [...backlog.map((p) => p.abertos), ...vazio(previsao.length)],
        connectNulls: false,
        symbol: "none",
        lineStyle: { color: paleta.serie1, width: 2 },
        itemStyle: { color: paleta.serie1 },
      },
      {
        name: "Previsão",
        type: "line",
        data: previstos,
        symbol: "none",
        lineStyle: { color: paleta.serie2, width: 2, type: "dashed" },
        itemStyle: { color: paleta.serie2 },
      },
    ],
  };
  return (
    <Grafico
      opcoes={opcoes}
      rotulo="Protocolos no acompanhamento por dia gravado, com a previsão tracejada dos próximos dias úteis e a linha interrompida nos dias sem gravação"
    />
  );
}

/** Protocolos no acompanhamento por região no fim do último dia gravado, em barras horizontais. */
export function GraficoPorRegiao({ regioes }: { regioes: { regiao: string; abertos: number }[] }) {
  const paleta = usePaleta();
  const ordem = [...regioes].reverse();
  const opcoes: Opcoes = {
    ...base(paleta),
    grid: { left: 8, right: 48, top: 8, bottom: 8, containLabel: true },
    tooltip: { ...(base(paleta).tooltip as object), axisPointer: { type: "shadow" } },
    legend: { show: false },
    xAxis: { ...eixoY(paleta), splitNumber: 3 },
    yAxis: {
      ...eixoX(
        paleta,
        ordem.map((r) => r.regiao),
      ),
      axisLabel: { color: paleta.texto, interval: 0 },
    },
    series: [
      {
        name: "No acompanhamento",
        type: "bar",
        data: ordem.map((r) => r.abertos),
        itemStyle: { color: paleta.serie1, borderRadius: [0, 4, 4, 0] },
        barMaxWidth: 14,
        label: {
          show: true,
          position: "right",
          color: paleta.texto,
          formatter: (p: { value: number }) => formatarNumero(p.value),
        },
      },
    ],
  };
  return (
    <Grafico
      opcoes={opcoes}
      altura={Math.max(160, ordem.length * 26 + 24)}
      rotulo="Protocolos no acompanhamento por região, em barras horizontais"
    />
  );
}
