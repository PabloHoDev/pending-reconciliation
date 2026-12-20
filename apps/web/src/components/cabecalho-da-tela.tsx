import type { ReactNode } from "react";
import { OrigemDosDados, type Origem } from "@/components/origem-dos-dados";

/** Título da tela e, nas telas de dados, a origem dos números logo abaixo. */
export function CabecalhoDaTela({
  titulo,
  descricao,
  origem,
  acoes,
}: {
  titulo: string;
  descricao?: ReactNode;
  origem?: Origem;
  acoes?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b pb-4">
      <div className="space-y-1.5">
        <h1 className="text-2xl font-semibold tracking-tight">{titulo}</h1>
        {descricao ? <p className="max-w-prose text-muted-foreground">{descricao}</p> : null}
        {origem ? <OrigemDosDados {...origem} /> : null}
      </div>
      {acoes ? <div className="flex items-center gap-2">{acoes}</div> : null}
    </header>
  );
}
