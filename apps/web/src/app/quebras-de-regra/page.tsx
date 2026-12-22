import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { CabecalhoDaTela } from "@/components/cabecalho-da-tela";
import {
  CelulaDaOrigem,
  CelulaDoParceiro,
  CelulaDoProtocolo,
  classeDoFiltro,
  classeDoLink,
  FiltrosDaConsulta,
} from "@/components/consultas/partes";
import { TabelaPaginada, type Coluna } from "@/components/tabela-paginada";
import { CAMPOS_OBRIGATORIOS_NA_TELA, filtrosNaUrl, lerFiltrosDasQuebras } from "@/lib/consultas";
import { formatarData, formatarNumero } from "@/lib/formatos";
import { hrefCom, lerPaginacao, lerParametro, type ParametrosDaUrl } from "@/lib/paginacao";
import { origemDosDados } from "@/servidor/acompanhamento";
import { bancoDaAplicacao } from "@/servidor/banco";
import { consultarQuebras, ultimaGravacao, type LinhaDaQuebra } from "@/servidor/consultas";

export const metadata: Metadata = { title: "Quebras de regra" };

export const dynamic = "force-dynamic";

const CAMINHO = "/quebras-de-regra";

const COLUNAS: Coluna<LinhaDaQuebra>[] = [
  {
    chave: "protocolo",
    titulo: "Protocolo",
    celula: (l) => <CelulaDoProtocolo protocolo={l.protocolo} />,
  },
  {
    chave: "campo",
    titulo: "Campo em branco",
    celula: (l) => CAMPOS_OBRIGATORIOS_NA_TELA[l.campo],
  },
  {
    chave: "crp",
    titulo: "Na CRP agora",
    celula: (l) =>
      l.emBrancoNaCrp ? (
        <span className="inline-flex items-center gap-1 font-medium">
          <AlertTriangle className="size-3.5 text-destructive" aria-hidden />
          Em branco
        </span>
      ) : (
        <span className="text-xs text-muted-foreground">
          {l.campo === "area" ? (l.area ?? "—") : (l.status ?? "—")} (valor mantido)
        </span>
      ),
  },
  {
    chave: "parceiro",
    titulo: "Parceiro",
    celula: (l) => <CelulaDoParceiro parceiro={l.parceiro} praca={l.praca} />,
  },
  { chave: "regiao", titulo: "Região", celula: (l) => l.regiao },
  {
    chave: "desde",
    titulo: "Desde",
    celula: (l) => <CelulaDaOrigem dia={l.desde} execucaoId={l.execucaoId} />,
  },
  {
    chave: "ultima",
    titulo: "Última vez",
    celula: (l) => (
      <div className="text-xs">
        <p>{formatarData(l.ultimaVez)}</p>
        <p className="text-muted-foreground">
          {l.origemUltima === "extrato" ? "Linha do extrato em branco" : "Em branco na CRP"}
        </p>
      </div>
    ),
  },
  {
    chave: "gravacoes",
    titulo: "Gravações",
    numerica: true,
    celula: (l) => formatarNumero(l.gravacoes),
  },
];

export default async function QuebrasDeRegra({
  searchParams,
}: {
  searchParams: Promise<ParametrosDaUrl>;
}) {
  const parametros = await searchParams;
  const filtros = lerFiltrosDasQuebras(parametros);
  const paginacao = lerPaginacao(parametros);
  const db = await bancoDaAplicacao();
  const [pagina, ultima, origem] = await Promise.all([
    consultarQuebras(db, filtros, paginacao),
    ultimaGravacao(db),
    origemDosDados(db),
  ]);
  const urlAtual: ParametrosDaUrl = {
    ...filtrosNaUrl(filtros),
    ...(lerParametro(parametros, "tamanho") === undefined
      ? {}
      : { tamanho: String(paginacao.tamanho) }),
  };

  return (
    <>
      <CabecalhoDaTela
        titulo="Quebras de regra"
        descricao="RN-08: área ou status em branco é erro de processo. O motor aponta e nunca preenche sozinho: ou a linha do extrato veio em branco e a CRP manteve o valor, ou o campo está em branco na CRP. Uma linha por protocolo e campo, desde a primeira gravação que apontou."
        origem={origem}
      />
      <FiltrosDaConsulta caminho={CAMINHO} regiao={filtros.regiao} parceiro={filtros.parceiro}>
        <label className="space-y-1 text-sm">
          <span className="block font-medium">Campo</span>
          <select name="campo" defaultValue={filtros.campo ?? ""} className={classeDoFiltro}>
            <option value="">Área e status</option>
            {Object.entries(CAMPOS_OBRIGATORIOS_NA_TELA).map(([campo, nome]) => (
              <option key={campo} value={campo}>
                {nome}
              </option>
            ))}
          </select>
        </label>
      </FiltrosDaConsulta>
      {ultima === null ? null : (
        <p className="mb-2 text-xs text-muted-foreground">
          A linha do extrato de cada quebra está na conferência da execução.{" "}
          <Link
            href={hrefCom(`/execucoes/${ultima}`, {}, { aba: "quebras" })}
            className={classeDoLink}
          >
            Quebras da última gravação
          </Link>
        </p>
      )}
      <TabelaPaginada
        legenda="Quebras de regra apontadas pelas gravações, das mais recentes para as mais antigas"
        colunas={COLUNAS}
        linhas={pagina.linhas}
        chaveDaLinha={(l) => `${l.protocolo}-${l.campo}`}
        total={pagina.total}
        paginacao={paginacao}
        caminho={CAMINHO}
        parametros={urlAtual}
        vazio="Nenhuma quebra de regra com esses filtros."
      />
    </>
  );
}
