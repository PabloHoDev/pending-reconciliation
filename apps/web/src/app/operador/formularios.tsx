"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { executarAcao, programar, remover, type EstadoDaAcao } from "./acoes";

function Retorno({ estado }: { estado: EstadoDaAcao }) {
  if (estado.mensagem === undefined) return null;
  return (
    <p
      role={estado.ok ? "status" : "alert"}
      className={estado.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}
    >
      {estado.mensagem}
    </p>
  );
}

export function BotaoDaAcao({
  acao,
  titulo,
  confirmacao,
  destrutiva = false,
}: {
  acao: string;
  titulo: string;
  confirmacao?: string;
  destrutiva?: boolean;
}) {
  const [estado, enviar, enviando] = useActionState<EstadoDaAcao, FormData>(executarAcao, {});
  return (
    <form
      action={enviar}
      onSubmit={(e) => {
        if (confirmacao !== undefined && !window.confirm(confirmacao)) e.preventDefault();
      }}
      className="space-y-2"
    >
      <input type="hidden" name="acao" value={acao} />
      <Button type="submit" variant={destrutiva ? "destructive" : "default"} disabled={enviando}>
        {enviando ? "Disparando…" : titulo}
      </Button>
      <Retorno estado={estado} />
    </form>
  );
}

export function FormularioDeDefeito({
  minimo,
  defeitos,
}: {
  minimo: string;
  defeitos: { valor: string; nome: string }[];
}) {
  const [estado, enviar, enviando] = useActionState<EstadoDaAcao, FormData>(programar, {});
  return (
    <form action={enviar} className="flex flex-wrap items-end gap-3">
      <label className="space-y-1.5 text-sm">
        <span className="block font-medium">Dia útil</span>
        <input
          type="date"
          name="dia"
          min={minimo}
          required
          className="h-9 rounded-md border border-input bg-background px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </label>
      <label className="space-y-1.5 text-sm">
        <span className="block font-medium">Defeito</span>
        <select
          name="defeito"
          className="h-9 rounded-md border border-input bg-background px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {defeitos.map((d) => (
            <option key={d.valor} value={d.valor}>
              {d.nome}
            </option>
          ))}
        </select>
      </label>
      <Button type="submit" variant="outline" disabled={enviando}>
        Programar
      </Button>
      <div className="basis-full">
        <Retorno estado={estado} />
      </div>
    </form>
  );
}

export function RemoverDefeito({ dia }: { dia: string }) {
  const [estado, enviar, enviando] = useActionState<EstadoDaAcao, FormData>(remover, {});
  return (
    <form action={enviar} className="inline-flex items-center gap-2">
      <input type="hidden" name="dia" value={dia} />
      <Button type="submit" variant="ghost" size="sm" disabled={enviando}>
        Remover
      </Button>
      {estado.ok === false ? <Retorno estado={estado} /> : null}
    </form>
  );
}
