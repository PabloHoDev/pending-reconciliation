import { ESTAGIOS_DAS_EQUIPES, FASES, type Equipe } from "@orvalia/db";
import type { Metadata } from "next";
import Link from "next/link";
import { CamposDaEquipe } from "@/components/acompanhamento/campos-da-equipe";
import { EdicaoDaEquipe } from "@/components/acompanhamento/edicao-da-equipe";
import { CabecalhoDaTela } from "@/components/cabecalho-da-tela";
import { enderecoDoProtocolo } from "@/lib/auditoria";
import { BotaoSimularAgora } from "@/components/simulacao/formulario-de-simulacao";
import { TabelaPaginada, type Coluna } from "@/components/tabela-paginada";
import { Button } from "@/components/ui/button";
import {
  ESTAGIOS_DO_FILTRO,
  FAIXAS_DE_IDADE,
  filtrosNaUrl,
  lerFiltros,
  NOMES_DAS_FASES,
  SEM_ESTAGIO,
  TAMANHO_MAXIMO_DA_BUSCA,
  type FiltrosDoAcompanhamento,
} from "@/lib/filtros-do-acompanhamento";
import { formatarData, formatarMoeda, formatarNumero } from "@/lib/formatos";
import { hrefCom, lerPaginacao, lerParametro, type ParametrosDaUrl } from "@/lib/paginacao";
import {
  CODIGOS_DE_REGIAO,
  NOMES_DAS_PERSONAS,
  equipeDaPersona,
  type Sessao,
} from "@/lib/personas";
import { cn } from "@/lib/utils";
import {
  analistasAtivos,
  consultarAcompanhamento,
  origemDosDados,
  type LinhaDoAcompanhamento,
} from "@/servidor/acompanhamento";
import { bancoDaAplicacao } from "@/servidor/banco";
import { lerSessao } from "@/servidor/sessao";
import { simularAgora } from "../execucoes/simular/acoes";
import { editarCampo } from "./acoes";

export const metadata: Metadata = { title: "Acompanhamento" };

/**
 * A simulação pela tela roda nesta função (#141): 7,7 s no ar, contra 300 s do plano. O limite explícito faz uma
 * simulação travada falhar em um minuto, em vez de segurar a trava da simulação (uma por vez) por cinco.
 */
export const maxDuration = 60;

const CAMINHO = "/acompanhamento";

/** A equipe que a persona edita nesta guia: a Central em qualquer região; o hub só na própria (RN-09). */
function equipeQueEdita(sessao: Sessao | undefined, regiao: string): Equipe | undefined {
  if (sessao === undefined) return undefined;
  const equipe = equipeDaPersona(sessao.persona);
  if (equipe === "hub" && sessao.persona === "hub" && sessao.regiao !== regiao) return undefined;
  return equipe;
}

function AvisoDaPersona({ sessao, regiao }: { sessao: Sessao | undefined; regiao: string }) {
  let texto: string;
  if (sessao === undefined) {
    texto = "Você está como visitante: tudo aqui é só leitura. Entre como analista para editar.";
  } else if (sessao.persona === "gestao") {
    texto = "A gestão da CRP mantém o cadastro e não edita protocolos (RN-13).";
  } else if (sessao.persona === "hub" && sessao.regiao !== regiao) {
    texto = `Você é ${NOMES_DAS_PERSONAS.hub} ${sessao.regiao}: nesta guia, só leitura. Você edita os protocolos da ${sessao.regiao}.`;
  } else if (sessao.persona === "hub") {
    texto = "Você edita analista, estágio e observação do hub nesta região. O resto é só leitura.";
  } else {
    texto =
      "Você edita analista, estágio e observação da Central em qualquer região. O resto é só leitura.";
  }
  return (
    <p className="mb-4 text-sm text-muted-foreground" role="note">
      {texto}{" "}
      {sessao === undefined ? (
        <Link href="/entrar" className="text-primary underline underline-offset-4">
          Entrar como persona
        </Link>
      ) : null}
    </p>
  );
}

function Guias({
  filtros,
  porRegiao,
}: {
  filtros: FiltrosDoAcompanhamento;
  porRegiao: Record<string, number>;
}) {
  return (
    <nav aria-label="Regiões" className="mb-4 flex flex-wrap gap-1 border-b pb-2 text-sm">
      {CODIGOS_DE_REGIAO.map((r) => (
        <Link
          key={r}
          href={hrefCom(CAMINHO, filtrosNaUrl(filtros), { regiao: r })}
          aria-current={r === filtros.regiao ? "page" : undefined}
          className={cn(
            "rounded-md px-2.5 py-1.5 text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            "aria-[current=page]:bg-accent aria-[current=page]:font-medium aria-[current=page]:text-foreground",
          )}
        >
          {r} <span className="text-xs tabular-nums">({formatarNumero(porRegiao[r] ?? 0)})</span>
        </Link>
      ))}
    </nav>
  );
}

const classeDoFiltro =
  "block h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Formulário GET: os filtros vão na URL e funcionam sem JavaScript (telas.md, seção 5). */
function Filtros({ filtros }: { filtros: FiltrosDoAcompanhamento }) {
  return (
    <form method="get" action={CAMINHO} className="mb-4 flex flex-wrap items-end gap-3">
      <input type="hidden" name="regiao" value={filtros.regiao} />
      <label className="space-y-1 text-sm">
        <span className="block font-medium">Fase</span>
        <select name="fase" defaultValue={filtros.fase ?? ""} className={classeDoFiltro}>
          <option value="">Todas</option>
          {FASES.map((f) => (
            <option key={f} value={f}>
              {NOMES_DAS_FASES[f]}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span className="block font-medium">Parceiro</span>
        <input
          type="search"
          name="parceiro"
          defaultValue={filtros.parceiro ?? ""}
          maxLength={TAMANHO_MAXIMO_DA_BUSCA}
          placeholder="Parte do nome"
          className={cn(classeDoFiltro, "w-56")}
        />
      </label>
      <label className="space-y-1 text-sm">
        <span className="block font-medium">Idade</span>
        <select name="idade" defaultValue={filtros.idade ?? ""} className={classeDoFiltro}>
          <option value="">Todas</option>
          {Object.entries(FAIXAS_DE_IDADE).map(([chave, { rotulo }]) => (
            <option key={chave} value={chave}>
              {rotulo}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span className="block font-medium">Estágio (hub ou Central)</span>
        <select name="estagio" defaultValue={filtros.estagio ?? ""} className={classeDoFiltro}>
          <option value="">Todos</option>
          <option value={SEM_ESTAGIO}>Sem estágio nas duas equipes</option>
          {ESTAGIOS_DO_FILTRO.map((e) => (
            <option key={e} value={e}>
              {e}
            </option>
          ))}
        </select>
      </label>
      <Button type="submit">Filtrar</Button>
      <Button variant="ghost" asChild>
        <Link href={hrefCom(CAMINHO, {}, { regiao: filtros.regiao })}>Limpar</Link>
      </Button>
    </form>
  );
}

export default async function Acompanhamento({
  searchParams,
}: {
  searchParams: Promise<ParametrosDaUrl>;
}) {
  const parametros = await searchParams;
  const sessao = await lerSessao();
  const filtros = lerFiltros(parametros, sessao);
  const paginacao = lerPaginacao(parametros);
  const equipe = equipeQueEdita(sessao, filtros.regiao);

  const db = await bancoDaAplicacao();
  const [pagina, origem, analistas] = await Promise.all([
    consultarAcompanhamento(db, filtros, paginacao),
    origemDosDados(db),
    equipe === undefined ? Promise.resolve([]) : analistasAtivos(db, equipe, filtros.regiao),
  ]);

  const coluna = (time: Equipe): Coluna<LinhaDoAcompanhamento> => ({
    chave: time,
    titulo: time === "hub" ? "Hub" : "Central",
    celula: (l) => {
      const valores =
        time === "hub"
          ? { analista: l.analistaHub, estagio: l.estagioHub, obs: l.obsHub }
          : { analista: l.analistaCentral, estagio: l.estagioCentral, obs: l.obsCentral };
      if (equipe !== time) return <CamposDaEquipe valores={valores} />;
      return (
        <EdicaoDaEquipe
          // Um protocolo que mudou no banco remonta o formulário com os valores novos.
          key={`${l.protocolo}-${l.versao}`}
          protocolo={l.protocolo}
          equipe={time}
          valores={valores}
          versao={l.versao}
          analistas={analistas}
          estagios={ESTAGIOS_DAS_EQUIPES[time]}
          acao={editarCampo}
        />
      );
    },
  });

  const colunas: Coluna<LinhaDoAcompanhamento>[] = [
    {
      chave: "protocolo",
      titulo: "Protocolo",
      celula: (l) => (
        <Link
          href={enderecoDoProtocolo(l.protocolo)}
          className="font-mono text-xs whitespace-nowrap text-primary underline-offset-4 hover:underline"
        >
          {l.protocolo}
        </Link>
      ),
    },
    {
      chave: "parceiro",
      titulo: "Parceiro",
      celula: (l) => (
        <div className="max-w-56">
          <p className="truncate" title={l.parceiro}>
            {l.parceiro}
          </p>
          <p className="text-xs text-muted-foreground">{l.praca}</p>
        </div>
      ),
    },
    { chave: "fase", titulo: "Fase", celula: (l) => NOMES_DAS_FASES[l.fase] },
    { chave: "valor", titulo: "Valor", celula: (l) => formatarMoeda(l.valor), numerica: true },
    {
      chave: "idade",
      titulo: "Idade",
      numerica: true,
      celula: (l) => (
        <div>
          <p>{l.idadeDias === null ? "—" : `${formatarNumero(l.idadeDias)} d`}</p>
          <p className="text-xs text-muted-foreground">desde {formatarData(l.dataInicio)}</p>
        </div>
      ),
    },
    coluna("hub"),
    coluna("central"),
  ];

  const urlAtual: ParametrosDaUrl = {
    ...filtrosNaUrl(filtros),
    ...(lerParametro(parametros, "tamanho") === undefined
      ? {}
      : { tamanho: String(paginacao.tamanho) }),
  };

  return (
    <>
      <CabecalhoDaTela
        titulo="Acompanhamento"
        descricao="As pendências em tratativa, uma guia por região. As equipes registram analista, estágio e observação; o resto vem do motor."
        origem={origem}
        acoes={<BotaoSimularAgora acao={simularAgora} />}
      />
      <AvisoDaPersona sessao={sessao} regiao={filtros.regiao} />
      <Guias filtros={filtros} porRegiao={pagina.porRegiao} />
      <Filtros filtros={filtros} />
      <TabelaPaginada
        legenda={`Protocolos em acompanhamento na ${filtros.regiao}, dos mais antigos para os mais novos`}
        colunas={colunas}
        linhas={pagina.linhas}
        chaveDaLinha={(l) => l.protocolo}
        total={pagina.total}
        paginacao={paginacao}
        caminho={CAMINHO}
        parametros={urlAtual}
      />
    </>
  );
}
