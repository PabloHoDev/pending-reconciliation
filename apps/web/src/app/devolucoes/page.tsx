import type { Metadata } from "next";
import { CabecalhoDaTela } from "@/components/cabecalho-da-tela";
import {
  CelulaDaOrigem,
  CelulaDoParceiro,
  CelulaDoProtocolo,
  FiltrosDaConsulta,
  Guias,
  nomeDaFase,
} from "@/components/consultas/partes";
import { TabelaPaginada, type Coluna } from "@/components/tabela-paginada";
import { Badge } from "@/components/ui/badge";
import {
  filtrosNaUrl,
  lerFiltrosDasDevolucoes,
  NOMES_DAS_SITUACOES_DA_DEVOLUCAO,
  SITUACOES_DA_DEVOLUCAO,
} from "@/lib/consultas";
import { formatarDataHora, formatarMoeda, formatarNumero } from "@/lib/formatos";
import { lerPaginacao, lerParametro, type ParametrosDaUrl } from "@/lib/paginacao";
import { origemDosDados } from "@/servidor/acompanhamento";
import { bancoDaAplicacao } from "@/servidor/banco";
import {
  consultarDevolucoes,
  situacoesDasDevolucoes,
  type LinhaDaDevolucao,
} from "@/servidor/consultas";

export const metadata: Metadata = { title: "Devoluções" };

export const dynamic = "force-dynamic";

const CAMINHO = "/devolucoes";

const COLUNAS: Coluna<LinhaDaDevolucao>[] = [
  {
    chave: "protocolo",
    titulo: "Protocolo",
    celula: (l) => <CelulaDoProtocolo protocolo={l.protocolo} />,
  },
  {
    chave: "situacao",
    titulo: "Situação",
    celula: (l) => (
      <Badge
        variant={l.situacao === "devolvido" ? "default" : "outline"}
        title={NOMES_DAS_SITUACOES_DA_DEVOLUCAO[l.situacao].descricao}
      >
        {NOMES_DAS_SITUACOES_DA_DEVOLUCAO[l.situacao].titulo}
      </Badge>
    ),
  },
  {
    chave: "parceiro",
    titulo: "Parceiro",
    celula: (l) => <CelulaDoParceiro parceiro={l.parceiro} praca={l.praca} />,
  },
  { chave: "regiao", titulo: "Região", celula: (l) => l.regiao },
  { chave: "fase", titulo: "Fase", celula: (l) => nomeDaFase(l.fase) },
  { chave: "valor", titulo: "Valor", numerica: true, celula: (l) => formatarMoeda(l.valor) },
  {
    chave: "estagios",
    titulo: "Estágios (hub · Central)",
    celula: (l) => (
      <span className="text-xs">
        {l.estagioHub ?? "—"} · {l.estagioCentral ?? "—"}
      </span>
    ),
  },
  {
    chave: "origem",
    titulo: "Desde",
    celula: (l) =>
      l.situacao === "devolvido" ? (
        <CelulaDaOrigem dia={l.chegouEm} execucaoId={l.execucaoId} />
      ) : (
        <span className="text-xs text-muted-foreground">
          {l.marcadoEm === null ? "—" : `Marcado em ${formatarDataHora(l.marcadoEm)}`}
        </span>
      ),
  },
];

export default async function Devolucoes({
  searchParams,
}: {
  searchParams: Promise<ParametrosDaUrl>;
}) {
  const parametros = await searchParams;
  const filtros = lerFiltrosDasDevolucoes(parametros);
  const paginacao = lerPaginacao(parametros);
  const db = await bancoDaAplicacao();
  const [pagina, situacoes, origem] = await Promise.all([
    consultarDevolucoes(db, filtros, paginacao),
    situacoesDasDevolucoes(db),
    origemDosDados(db),
  ]);
  const naUrl = filtrosNaUrl(filtros);
  const urlAtual: ParametrosDaUrl = {
    ...naUrl,
    ...(lerParametro(parametros, "tamanho") === undefined
      ? {}
      : { tamanho: String(paginacao.tamanho) }),
  };
  const total = Object.values(situacoes).reduce((s, n) => s + n, 0);

  return (
    <>
      <CabecalhoDaTela
        titulo="Devoluções"
        descricao="RN-07: o protocolo com DEVOLVIDO no estágio do hub e no da Central vai para devoluções na gravação, aberto ou concluído. Marcado nos dois, ele espera a próxima gravação; marcado em um só, fica no acompanhamento e só entra na contagem."
        origem={origem}
      />
      <Guias
        rotulo="Situação"
        caminho={CAMINHO}
        chave="situacao"
        atual={filtros.situacao}
        filtros={naUrl}
        guias={[
          {
            valor: undefined,
            titulo: (
              <>
                Todas <span className="text-xs tabular-nums">({formatarNumero(total)})</span>
              </>
            ),
          },
          ...SITUACOES_DA_DEVOLUCAO.map((s) => ({
            valor: s,
            descricao: NOMES_DAS_SITUACOES_DA_DEVOLUCAO[s].descricao,
            titulo: (
              <>
                {NOMES_DAS_SITUACOES_DA_DEVOLUCAO[s].titulo}{" "}
                <span className="text-xs tabular-nums">({formatarNumero(situacoes[s] ?? 0)})</span>
              </>
            ),
          })),
        ]}
      />
      <FiltrosDaConsulta
        caminho={CAMINHO}
        regiao={filtros.regiao}
        parceiro={filtros.parceiro}
        escondidos={{ situacao: filtros.situacao }}
      />
      <TabelaPaginada
        legenda="Devoluções e protocolos marcados DEVOLVIDO"
        colunas={COLUNAS}
        linhas={pagina.linhas}
        chaveDaLinha={(l) => l.protocolo}
        total={pagina.total}
        paginacao={paginacao}
        caminho={CAMINHO}
        parametros={urlAtual}
        vazio="Nenhum protocolo devolvido ou marcado com esses filtros."
      />
    </>
  );
}
