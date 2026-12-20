import { CalendarDays, Database } from "lucide-react";
import { formatarData, formatarDataHora } from "@/lib/formatos";

export interface Origem {
  /** Dia de negócio dos números (`AAAA-MM-DD`); `null` antes da primeira gravação. */
  diaDeNegocio: string | null;
  /** A execução gravada de onde vêm os números. */
  execucao: { id: number | string; iniciadaEm: Date | string } | null;
}

/**
 * Toda tela de dados diz de qual dia de negócio e de qual execução os números vêm (telas.md, seção 5).
 */
export function OrigemDosDados({ diaDeNegocio, execucao }: Origem) {
  if (diaDeNegocio === null || execucao === null) {
    return (
      <p className="text-sm text-muted-foreground" role="status">
        Nenhum dia gravado ainda: rode a implantação e a primeira gravação.
      </p>
    );
  }
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
      <span className="inline-flex items-center gap-1.5">
        <CalendarDays className="size-4" aria-hidden />
        Dia de negócio{" "}
        <time dateTime={diaDeNegocio} className="font-medium text-foreground">
          {formatarData(diaDeNegocio)}
        </time>
      </span>
      <span className="inline-flex items-center gap-1.5">
        <Database className="size-4" aria-hidden />
        Execução <span className="font-medium text-foreground">#{execucao.id}</span>, de{" "}
        {formatarDataHora(execucao.iniciadaEm)}
      </span>
    </p>
  );
}
