import type { Metadata } from "next";
import { CabecalhoDaTela } from "@/components/cabecalho-da-tela";
import {
  CelulaDaOrigem,
  CelulaDoParceiro,
  CelulaDoProtocolo,
  FiltrosDaConsulta,
  Guias,
} from "@/components/consultas/partes";
import { TabelaPaginada, type Coluna } from "@/components/tabela-paginada";
import { filtrosNaUrl, lerFiltrosDoArquivo, type FiltrosDoArquivo } from "@/lib/consultas";
import { formatarData, formatarMoeda, formatarNumero } from "@/lib/formatos";
import { lerPaginacao, lerParametro, type ParametrosDaUrl } from "@/lib/paginacao";
import { origemDosDados } from "@/servidor/acompanhamento";
import { bancoDaAplicacao } from "@/servidor/banco";
import { anosDoArquivo, consultarArquivo, type LinhaDoArquivo } from "@/servidor/consultas";

export const metadata: Metadata = { title: "Arquivo" };

// O arquivo cresce a cada gravação: a página lê o banco a cada pedido, nunca no build.
export const dynamic = "force-dynamic";

const CAMINHO = "/arquivo";

const COLUNAS: Coluna<LinhaDoArquivo>[] = [
  {
    chave: "protocolo",
    titulo: "Protocolo",
    celula: (l) => <CelulaDoProtocolo protocolo={l.protocolo} />,
  },
  {
    chave: "parceiro",
    titulo: "Parceiro",
    celula: (l) => <CelulaDoParceiro parceiro={l.parceiro} praca={l.praca} />,
  },
  { chave: "regiao", titulo: "Região", celula: (l) => l.regiao },
  {
    chave: "area",
    titulo: "Área e status",
    celula: (l) => (
      <div className="text-xs">
        <p>{l.area ?? "—"}</p>
        <p className="text-muted-foreground">{l.status ?? "—"}</p>
      </div>
    ),
  },
  { chave: "deposito", titulo: "Depósito", celula: (l) => formatarData(l.dataDeposito) },
  { chave: "conclusao", titulo: "Conclusão", celula: (l) => formatarData(l.dataConclusao) },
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
    titulo: "Chegou ao arquivo",
    celula: (l) => <CelulaDaOrigem dia={l.chegouEm} execucaoId={l.execucaoId} />,
  },
];

export default async function Arquivo({
  searchParams,
}: {
  searchParams: Promise<ParametrosDaUrl>;
}) {
  const parametros = await searchParams;
  const db = await bancoDaAplicacao();
  const anos = await anosDoArquivo(db);
  const lidos = lerFiltrosDoArquivo(parametros);
  // Sem ano na URL (ou um ano sem arquivo), abre o mais recente.
  const ano = anos.some((a) => a.ano === lidos.ano) ? lidos.ano : anos[0]?.ano;
  const filtros: FiltrosDoArquivo = { ...lidos };
  if (ano === undefined) delete filtros.ano;
  else filtros.ano = ano;
  const paginacao = lerPaginacao(parametros);
  const [pagina, origem] = await Promise.all([
    consultarArquivo(db, filtros, paginacao),
    origemDosDados(db),
  ]);
  const naUrl = filtrosNaUrl(filtros);
  const urlAtual: ParametrosDaUrl = {
    ...naUrl,
    ...(lerParametro(parametros, "tamanho") === undefined
      ? {}
      : { tamanho: String(paginacao.tamanho) }),
  };

  return (
    <>
      <CabecalhoDaTela
        titulo="Arquivo"
        descricao="Os concluídos, no arquivo do ano do depósito (RN-06), com o dia de negócio e a gravação que os trouxe. Os estágios do arquivo são do motor: as equipes não editam aqui."
        origem={origem}
      />
      <Guias
        rotulo="Ano do depósito"
        caminho={CAMINHO}
        chave="ano"
        atual={filtros.ano === undefined ? undefined : String(filtros.ano)}
        filtros={naUrl}
        guias={anos.map((a) => ({
          valor: String(a.ano),
          titulo: (
            <>
              {a.ano} <span className="text-xs tabular-nums">({formatarNumero(a.protocolos)})</span>
            </>
          ),
        }))}
      />
      <FiltrosDaConsulta
        caminho={CAMINHO}
        regiao={filtros.regiao}
        parceiro={filtros.parceiro}
        escondidos={{ ano: filtros.ano === undefined ? undefined : String(filtros.ano) }}
      />
      <TabelaPaginada
        legenda={`Arquivo de ${filtros.ano ?? "todos os anos"}, dos concluídos mais recentes para os mais antigos`}
        colunas={COLUNAS}
        linhas={pagina.linhas}
        chaveDaLinha={(l) => l.protocolo}
        total={pagina.total}
        paginacao={paginacao}
        caminho={CAMINHO}
        parametros={urlAtual}
        vazio="Nenhum protocolo no arquivo com esses filtros."
      />
    </>
  );
}
