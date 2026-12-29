import Link from "next/link";
import { CircleSlash } from "lucide-react";
import { formatarData } from "@/lib/formatos";
import type { DiaSemGravacao, MotivoSemGravacao } from "@/servidor/execucoes";

/** O nome curto de cada motivo, ao lado do dia (#250). */
export const NOMES_DOS_MOTIVOS: Record<MotivoSemGravacao, string> = {
  trava: "travas",
  volume: "volume fora do normal",
  erro: "erro",
  em_andamento: "em andamento",
  nao_tentada: "sem tentativa",
};

const link = "text-primary underline-offset-4 hover:underline";

/**
 * Os dias úteis sem gravação, cada um com o motivo e a gravação que trouxe o movimento dele (#250). O extrato é a foto
 * inteira do ERP: nada se perde, mas o dia fica sem a própria foto no painel, e aqui está o porquê.
 */
export function ListaDeDiasSemGravacao({ dias }: { dias: DiaSemGravacao[] }) {
  if (dias.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Todo dia útil desde a primeira gravação foi gravado.
      </p>
    );
  }
  return (
    <ul className="space-y-2 text-sm" aria-label="Dias úteis sem gravação">
      {[...dias].reverse().map((d) => (
        <li key={d.dia} className="flex items-start gap-2">
          <CircleSlash className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div>
            <p>
              <span className="font-medium">
                {d.execucaoId === null ? (
                  formatarData(d.dia)
                ) : (
                  <Link href={`/execucoes/${encodeURIComponent(d.execucaoId)}`} className={link}>
                    {formatarData(d.dia)}
                  </Link>
                )}
              </span>{" "}
              · {NOMES_DOS_MOTIVOS[d.motivo]}
            </p>
            <p className="text-muted-foreground">
              {d.detalhe}{" "}
              {d.cobertoPor === null ? (
                "O movimento do dia entra na próxima gravação."
              ) : (
                <>
                  O movimento entrou na gravação de{" "}
                  <Link
                    href={`/execucoes/${encodeURIComponent(d.cobertoPor.execucaoId)}`}
                    className={link}
                  >
                    {formatarData(d.cobertoPor.dia)}
                  </Link>
                  .
                </>
              )}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}
