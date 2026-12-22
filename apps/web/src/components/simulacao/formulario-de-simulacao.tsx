"use client";

import type { DefeitoDaSimulacao } from "@orvalia/db";
import { AlertTriangle, Play } from "lucide-react";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { DEFEITOS_NA_TELA } from "@/lib/simulacao";

export interface EstadoDoFormulario {
  mensagem: string | null;
}

type Acao = (anterior: EstadoDoFormulario, formulario: FormData) => Promise<EstadoDoFormulario>;

/** A recusa do servidor (limite, outra simulação rodando, sem extrato), lida pelo leitor de tela assim que chega. */
function Recusa({ mensagem }: { mensagem: string | null }) {
  return (
    <p role="alert" className="text-sm">
      {mensagem === null ? null : (
        <span className="flex items-start gap-2 rounded-md border border-destructive/40 p-3">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          {mensagem}
        </span>
      )}
    </p>
  );
}

/**
 * O formulário da tela Simular (#129): escolhe o defeito e roda. Funciona sem JavaScript (é um `<form>` com Server
 * Action); com ele, o botão mostra que a simulação está rodando, o que leva alguns segundos.
 */
export function FormularioDeSimulacao({ acao }: { acao: Acao }) {
  const [estado, enviar, rodando] = useActionState(acao, { mensagem: null });
  return (
    <form action={enviar} className="max-w-prose space-y-4">
      <fieldset className="space-y-2">
        <legend className="mb-2 font-medium">Defeito injetado no extrato</legend>
        {(Object.keys(DEFEITOS_NA_TELA) as DefeitoDaSimulacao[]).map((d, i) => (
          <label
            key={d}
            className="flex cursor-pointer items-start gap-3 rounded-md border p-3 has-[:checked]:border-primary has-[:checked]:bg-accent/40"
          >
            <input
              type="radio"
              name="defeito"
              value={d}
              defaultChecked={i === 0}
              className="mt-1 accent-primary"
            />
            <span className="space-y-0.5">
              <span className="block font-medium">{DEFEITOS_NA_TELA[d].titulo}</span>
              <span className="block text-sm text-muted-foreground">
                {DEFEITOS_NA_TELA[d].descricao}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <input type="hidden" name="aba" value="resumo" />
      <Button type="submit" disabled={rodando}>
        <Play aria-hidden />
        {rodando ? "Simulando…" : "Simular"}
      </Button>
      <Recusa mensagem={estado.mensagem} />
    </form>
  );
}

/** O botão "Simular agora" do acompanhamento: sem defeito, direto para a aba de devolução (telas.md, seção 4). */
export function BotaoSimularAgora({ acao }: { acao: Acao }) {
  const [estado, enviar, rodando] = useActionState(acao, { mensagem: null });
  return (
    <form action={enviar} className="flex flex-col items-end gap-2">
      <input type="hidden" name="defeito" value="nenhum" />
      <input type="hidden" name="aba" value="devolucao" />
      <Button type="submit" variant="outline" size="sm" disabled={rodando}>
        <Play aria-hidden />
        {rodando ? "Simulando…" : "Simular agora"}
      </Button>
      <div className="max-w-sm">
        <Recusa mensagem={estado.mensagem} />
      </div>
    </form>
  );
}
