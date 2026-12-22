import type { Fase } from "@orvalia/db";
import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { enderecoDoProtocolo } from "@/lib/auditoria";
import { NOMES_DAS_FASES, TAMANHO_MAXIMO_DA_BUSCA } from "@/lib/filtros-do-acompanhamento";
import { formatarData } from "@/lib/formatos";
import { hrefCom } from "@/lib/paginacao";
import { CODIGOS_DE_REGIAO } from "@/lib/personas";
import { cn } from "@/lib/utils";

/** As partes comuns das telas de consulta (#131): filtros, guias e as células que se repetem. */

export const classeDoLink = "text-primary underline-offset-4 hover:underline";

export const classeDoFiltro =
  "block h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function CelulaDoProtocolo({ protocolo }: { protocolo: string }) {
  return (
    <Link
      href={enderecoDoProtocolo(protocolo)}
      className={cn("font-mono text-xs whitespace-nowrap", classeDoLink)}
    >
      {protocolo}
    </Link>
  );
}

export function CelulaDoParceiro({ parceiro, praca }: { parceiro: string; praca: string }) {
  return (
    <div className="max-w-56">
      <p className="truncate" title={parceiro}>
        {parceiro}
      </p>
      <p className="text-xs text-muted-foreground">{praca}</p>
    </div>
  );
}

export const nomeDaFase = (fase: Fase) => NOMES_DAS_FASES[fase];

/** O dia de negócio e a gravação que levaram o protocolo até ali; sem gravação, a implantação. */
export function CelulaDaOrigem({
  dia,
  execucaoId,
  rotulo = "Gravação de",
}: {
  dia: string | null;
  execucaoId: string | null;
  rotulo?: string;
}) {
  if (execucaoId === null) {
    return (
      <span className="text-muted-foreground">
        Implantação{dia ? ` (${formatarData(dia)})` : ""}
      </span>
    );
  }
  return (
    <Link href={`/execucoes/${execucaoId}`} className={cn("whitespace-nowrap", classeDoLink)}>
      {rotulo} {formatarData(dia)}
    </Link>
  );
}

/** Guias de navegação (ano do arquivo, situação da devolução): cada uma é um link que preserva os outros filtros. */
export function Guias({
  rotulo,
  caminho,
  chave,
  atual,
  guias,
  filtros,
}: {
  rotulo: string;
  caminho: string;
  chave: string;
  atual: string | undefined;
  guias: { valor: string | undefined; titulo: ReactNode; descricao?: string }[];
  filtros: Record<string, string>;
}) {
  return (
    <nav aria-label={rotulo} className="mb-4 flex flex-wrap gap-1 border-b pb-2">
      {guias.map((g) => (
        <Link
          key={g.valor ?? "todas"}
          href={hrefCom(caminho, filtros, { [chave]: g.valor })}
          aria-current={g.valor === atual ? "page" : undefined}
          title={g.descricao}
          className={cn(
            "rounded-md px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground",
            "aria-[current=page]:bg-accent aria-[current=page]:font-medium aria-[current=page]:text-foreground",
          )}
        >
          {g.titulo}
        </Link>
      ))}
    </nav>
  );
}

/**
 * Formulário GET com região e parceiro, mais os campos próprios da tela. Os filtros vão na URL e funcionam sem
 * JavaScript (telas.md, seção 5); a guia aberta segue num campo escondido.
 */
export function FiltrosDaConsulta({
  caminho,
  regiao,
  parceiro,
  escondidos = {},
  children,
}: {
  caminho: string;
  regiao: string | undefined;
  parceiro: string | undefined;
  escondidos?: Record<string, string | undefined>;
  children?: ReactNode;
}) {
  const limpar = Object.fromEntries(
    Object.entries(escondidos).filter((e): e is [string, string] => e[1] !== undefined),
  );
  return (
    <form method="get" action={caminho} className="mb-4 flex flex-wrap items-end gap-3">
      {Object.entries(limpar).map(([nome, valor]) => (
        <input key={nome} type="hidden" name={nome} value={valor} />
      ))}
      <label className="space-y-1 text-sm">
        <span className="block font-medium">Região</span>
        <select name="regiao" defaultValue={regiao ?? ""} className={classeDoFiltro}>
          <option value="">Todas</option>
          {CODIGOS_DE_REGIAO.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span className="block font-medium">Parceiro</span>
        <input
          type="search"
          name="parceiro"
          defaultValue={parceiro ?? ""}
          maxLength={TAMANHO_MAXIMO_DA_BUSCA}
          placeholder="Parte do nome"
          className={cn(classeDoFiltro, "w-56")}
        />
      </label>
      {children}
      <Button type="submit">Filtrar</Button>
      <Button variant="ghost" asChild>
        <Link href={hrefCom(caminho, {}, limpar)}>Limpar</Link>
      </Button>
    </form>
  );
}
