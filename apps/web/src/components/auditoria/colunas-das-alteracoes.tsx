import Link from "next/link";
import type { Coluna } from "@/components/tabela-paginada";
import { Badge } from "@/components/ui/badge";
import { enderecoDoProtocolo, NOMES_DAS_ORIGENS, NOMES_DOS_CAMPOS } from "@/lib/auditoria";
import { formatarData, formatarDataHora } from "@/lib/formatos";
import type { Alteracao } from "@/servidor/auditoria";

const classeDoLink = "text-primary underline-offset-4 hover:underline";

/** Um valor da trilha como texto: em branco vira um traço, nunca HTML (a observação é texto de visitante). */
function Valor({ valor }: { valor: string | null }) {
  return valor === null ? (
    <span className="text-muted-foreground">—</span>
  ) : (
    <span className="break-words">{valor}</span>
  );
}

/**
 * As colunas da trilha de auditoria, as mesmas na tela de auditoria e na do protocolo. Na do protocolo, a coluna do
 * protocolo sai, porque é sempre o mesmo.
 */
export function colunasDasAlteracoes({
  comProtocolo,
}: {
  comProtocolo: boolean;
}): Coluna<Alteracao>[] {
  const colunas: (Coluna<Alteracao> | null)[] = [
    {
      chave: "em",
      titulo: "Quando",
      celula: (a) => <span className="whitespace-nowrap">{formatarDataHora(a.em)}</span>,
    },
    comProtocolo
      ? {
          chave: "protocolo",
          titulo: "Protocolo",
          celula: (a) => (
            <Link
              href={enderecoDoProtocolo(a.protocolo)}
              className={`font-mono text-xs whitespace-nowrap ${classeDoLink}`}
            >
              {a.protocolo}
            </Link>
          ),
        }
      : null,
    { chave: "campo", titulo: "Campo", celula: (a) => NOMES_DOS_CAMPOS[a.campo] ?? a.campo },
    {
      chave: "antes",
      titulo: "Antes",
      celula: (a) => (
        <div className="max-w-64">
          <Valor valor={a.antes} />
        </div>
      ),
    },
    {
      chave: "depois",
      titulo: "Depois",
      celula: (a) => (
        <div className="max-w-64">
          <Valor valor={a.depois} />
        </div>
      ),
    },
    {
      chave: "origem",
      titulo: "Quem",
      celula: (a) => (
        <div className="space-y-1">
          <Badge variant={a.origem === "motor" ? "outline" : "secondary"}>
            {NOMES_DAS_ORIGENS[a.origem]}
          </Badge>
          {a.execucaoId === null ? (
            <p className="max-w-56 text-xs text-muted-foreground">{a.usuario}</p>
          ) : (
            <p className="text-xs">
              <Link href={`/execucoes/${a.execucaoId}`} className={classeDoLink}>
                Gravação de {formatarData(a.diaDeNegocio)}
              </Link>
            </p>
          )}
        </div>
      ),
    },
  ];
  return colunas.filter((c): c is Coluna<Alteracao> => c !== null);
}
