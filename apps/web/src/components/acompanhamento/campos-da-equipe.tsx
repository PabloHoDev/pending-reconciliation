import { Badge } from "@/components/ui/badge";

export interface ValoresDaEquipe {
  analista: string | null;
  estagio: string | null;
  obs: string | null;
}

/**
 * Os campos de uma equipe, só para leitura. A observação é texto de visitante e sai sempre como texto (ADR-0004,
 * item 2): o React escapa o conteúdo, e nada aqui usa `dangerouslySetInnerHTML`.
 */
export function CamposDaEquipe({ valores }: { valores: ValoresDaEquipe }) {
  const { analista, estagio, obs } = valores;
  if (analista === null && estagio === null && obs === null) {
    return <span className="text-muted-foreground">—</span>;
  }
  return (
    <div className="max-w-64 space-y-1">
      {estagio !== null ? <Badge variant="secondary">{estagio}</Badge> : null}
      {analista !== null ? <p className="text-xs text-muted-foreground">{analista}</p> : null}
      {obs !== null ? <p className="text-xs break-words whitespace-pre-wrap">{obs}</p> : null}
    </div>
  );
}
