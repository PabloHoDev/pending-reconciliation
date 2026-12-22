import type { Metadata } from "next";
import Link from "next/link";
import { colunasDasAlteracoes } from "@/components/auditoria/colunas-das-alteracoes";
import { CabecalhoDaTela } from "@/components/cabecalho-da-tela";
import { TabelaPaginada } from "@/components/tabela-paginada";
import { Button } from "@/components/ui/button";
import {
  CAMPOS_AUDITADOS,
  filtrosDaAuditoriaNaUrl,
  lerFiltrosDaAuditoria,
  NOMES_DAS_ORIGENS,
  NOMES_DOS_CAMPOS,
  type FiltrosDaAuditoria,
} from "@/lib/auditoria";
import { lerPaginacao, lerParametro, type ParametrosDaUrl } from "@/lib/paginacao";
import { cn } from "@/lib/utils";
import { origemDosDados } from "@/servidor/acompanhamento";
import { consultarAlteracoes } from "@/servidor/auditoria";
import { bancoDaAplicacao } from "@/servidor/banco";

export const metadata: Metadata = { title: "Auditoria" };

// A trilha muda a cada edição e a cada gravação: a página lê o banco a cada pedido, nunca no build.
export const dynamic = "force-dynamic";

const CAMINHO = "/auditoria";

const classeDoFiltro =
  "block h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Formulário GET: os filtros vão na URL e funcionam sem JavaScript (telas.md, seção 5). */
function Filtros({ filtros }: { filtros: FiltrosDaAuditoria }) {
  return (
    <form method="get" action={CAMINHO} className="mb-4 flex flex-wrap items-end gap-3">
      <label className="space-y-1 text-sm">
        <span className="block font-medium">Protocolo</span>
        <input
          type="search"
          name="protocolo"
          defaultValue={filtros.protocolo ?? ""}
          maxLength={20}
          placeholder="RP-2026-0000000"
          className={cn(classeDoFiltro, "w-44 font-mono")}
        />
      </label>
      <label className="space-y-1 text-sm">
        <span className="block font-medium">Campo</span>
        <select name="campo" defaultValue={filtros.campo ?? ""} className={classeDoFiltro}>
          <option value="">Todos</option>
          {CAMPOS_AUDITADOS.map((c) => (
            <option key={c} value={c}>
              {NOMES_DOS_CAMPOS[c]}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span className="block font-medium">Quem</span>
        <select name="origem" defaultValue={filtros.origem ?? ""} className={classeDoFiltro}>
          <option value="">Motor e equipes</option>
          {Object.entries(NOMES_DAS_ORIGENS).map(([origem, nome]) => (
            <option key={origem} value={origem}>
              {nome}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span className="block font-medium">De</span>
        <input type="date" name="de" defaultValue={filtros.de ?? ""} className={classeDoFiltro} />
      </label>
      <label className="space-y-1 text-sm">
        <span className="block font-medium">Até</span>
        <input type="date" name="ate" defaultValue={filtros.ate ?? ""} className={classeDoFiltro} />
      </label>
      <Button type="submit">Filtrar</Button>
      <Button variant="ghost" asChild>
        <Link href={CAMINHO}>Limpar</Link>
      </Button>
    </form>
  );
}

export default async function Auditoria({
  searchParams,
}: {
  searchParams: Promise<ParametrosDaUrl>;
}) {
  const parametros = await searchParams;
  const filtros = lerFiltrosDaAuditoria(parametros);
  const paginacao = lerPaginacao(parametros);
  const db = await bancoDaAplicacao();
  const [pagina, origem] = await Promise.all([
    consultarAlteracoes(db, filtros, paginacao),
    origemDosDados(db),
  ]);
  const urlAtual: ParametrosDaUrl = {
    ...filtrosDaAuditoriaNaUrl(filtros),
    ...(lerParametro(parametros, "tamanho") === undefined
      ? {}
      : { tamanho: String(paginacao.tamanho) }),
  };

  return (
    <>
      <CabecalhoDaTela
        titulo="Auditoria"
        descricao="Cada campo que o motor ou uma equipe alterou num protocolo, com o valor de antes, o de depois, quem fez e quando. A trilha só recebe inclusão: nada aqui se reescreve."
        origem={origem}
      />
      <Filtros filtros={filtros} />
      <p className="mb-2 text-xs text-muted-foreground">
        O período é o dia em que a alteração entrou na trilha, no horário de Brasília. As do motor
        dizem também o dia de negócio da gravação.
      </p>
      <TabelaPaginada
        legenda="Alterações de protocolo, da mais recente para a mais antiga"
        colunas={colunasDasAlteracoes({ comProtocolo: true })}
        linhas={pagina.linhas}
        chaveDaLinha={(a) => a.id}
        total={pagina.total}
        paginacao={paginacao}
        caminho={CAMINHO}
        parametros={urlAtual}
      />
    </>
  );
}
