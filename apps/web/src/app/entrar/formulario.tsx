"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  CODIGOS_DE_REGIAO,
  DESCRICOES_DAS_PERSONAS,
  NOMES_DAS_PERSONAS,
  PERSONAS,
  type Persona,
} from "@/lib/personas";
import { entrarComoPersona, type EstadoDaEntrada } from "./acoes";

export function FormularioDeEntrada() {
  const [estado, enviar, enviando] = useActionState<EstadoDaEntrada, FormData>(
    entrarComoPersona,
    {},
  );
  const [persona, setPersona] = useState<Persona>("hub");

  return (
    <form action={enviar} className="max-w-xl space-y-6">
      <fieldset className="space-y-3">
        <legend className="mb-2 font-medium">Persona</legend>
        {PERSONAS.map((p) => (
          <label
            key={p}
            className="flex cursor-pointer gap-3 rounded-lg border bg-card p-4 has-[:checked]:border-primary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
          >
            <input
              type="radio"
              name="persona"
              value={p}
              checked={persona === p}
              onChange={() => setPersona(p)}
              className="mt-1 accent-primary"
            />
            <span>
              <span className="block font-medium">{NOMES_DAS_PERSONAS[p]}</span>
              <span className="block text-sm text-muted-foreground">
                {DESCRICOES_DAS_PERSONAS[p]}
              </span>
            </span>
          </label>
        ))}
      </fieldset>

      {persona === "hub" ? (
        <label className="block space-y-1.5">
          <span className="font-medium">Região do hub</span>
          <select
            name="regiao"
            defaultValue="R03"
            className="block h-9 w-40 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {CODIGOS_DE_REGIAO.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {estado.erro ? (
        <p role="alert" className="text-sm text-destructive">
          {estado.erro}
        </p>
      ) : null}

      <Button type="submit" disabled={enviando}>
        {enviando ? "Entrando…" : "Entrar"}
      </Button>
    </form>
  );
}
