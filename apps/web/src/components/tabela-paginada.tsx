import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatarNumero } from "@/lib/formatos";
import {
  TAMANHOS_DE_PAGINA,
  faixaDaPagina,
  hrefCom,
  totalDePaginas,
  type Paginacao,
  type ParametrosDaUrl,
} from "@/lib/paginacao";
import { cn } from "@/lib/utils";

export interface Coluna<Linha> {
  /** Identifica a coluna (chave do React). */
  chave: string;
  titulo: string;
  celula: (linha: Linha) => ReactNode;
  /** Números alinham à direita, com algarismos de largura fixa. */
  numerica?: boolean;
}

/**
 * Tabela que recebe só a página já consultada no servidor (`LIMIT`/`OFFSET`) e o total, e navega por links: cada
 * página é uma URL, funciona sem JavaScript e no teclado (Tab até o link, Enter).
 */
export function TabelaPaginada<Linha>({
  legenda,
  colunas,
  linhas,
  chaveDaLinha,
  total,
  paginacao,
  caminho,
  parametros,
  vazio = "Nenhuma linha com esses filtros.",
}: {
  /** Descreve a tabela para leitores de tela (vai no `<caption>`). */
  legenda: string;
  colunas: readonly Coluna<Linha>[];
  linhas: readonly Linha[];
  chaveDaLinha: (linha: Linha) => string | number;
  total: number;
  paginacao: Paginacao;
  caminho: string;
  parametros: ParametrosDaUrl;
  vazio?: string;
}) {
  const paginas = totalDePaginas(total, paginacao.tamanho);
  const { de, ate } = faixaDaPagina(paginacao, total);
  const anterior = paginacao.pagina > 1 ? paginacao.pagina - 1 : undefined;
  const proxima = paginacao.pagina < paginas ? paginacao.pagina + 1 : undefined;

  return (
    <div className="space-y-3">
      <Table>
        <TableCaption className="sr-only">{legenda}</TableCaption>
        <TableHeader>
          <TableRow>
            {colunas.map((c) => (
              <TableHead key={c.chave} scope="col" className={cn(c.numerica && "text-right")}>
                {c.titulo}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {linhas.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={colunas.length}
                className="py-8 text-center text-muted-foreground"
              >
                {vazio}
              </TableCell>
            </TableRow>
          ) : (
            linhas.map((linha) => (
              <TableRow key={chaveDaLinha(linha)}>
                {colunas.map((c) => (
                  <TableCell key={c.chave} className={cn(c.numerica && "text-right tabular-nums")}>
                    {c.celula(linha)}
                  </TableCell>
                ))}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>

      <nav
        aria-label="Paginação"
        className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground"
      >
        <p aria-live="polite">
          {total === 0
            ? "0 linhas"
            : `${formatarNumero(de)}–${formatarNumero(ate)} de ${formatarNumero(total)}`}
        </p>
        <div className="flex items-center gap-1">
          <span className="mr-1">Por página:</span>
          {TAMANHOS_DE_PAGINA.map((t) => (
            <Link
              key={t}
              href={hrefCom(caminho, parametros, { tamanho: t })}
              aria-current={t === paginacao.tamanho ? "true" : undefined}
              className="rounded px-1.5 py-0.5 hover:text-foreground aria-[current=true]:font-semibold aria-[current=true]:text-foreground"
            >
              {t}
            </Link>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <LinkDePagina rotulo="Página anterior" pagina={anterior} {...{ caminho, parametros }}>
            <ChevronLeft aria-hidden />
          </LinkDePagina>
          <span>
            Página {formatarNumero(paginacao.pagina)} de {formatarNumero(paginas)}
          </span>
          <LinkDePagina rotulo="Próxima página" pagina={proxima} {...{ caminho, parametros }}>
            <ChevronRight aria-hidden />
          </LinkDePagina>
        </div>
      </nav>
    </div>
  );
}

function LinkDePagina({
  rotulo,
  pagina,
  caminho,
  parametros,
  children,
}: {
  rotulo: string;
  pagina: number | undefined;
  caminho: string;
  parametros: ParametrosDaUrl;
  children: ReactNode;
}) {
  if (pagina === undefined) {
    return (
      <Button variant="outline" size="icon" disabled aria-label={rotulo}>
        {children}
      </Button>
    );
  }
  return (
    <Button variant="outline" size="icon" asChild>
      <Link href={hrefCom(caminho, parametros, { pagina })} aria-label={rotulo}>
        {children}
      </Link>
    </Button>
  );
}
