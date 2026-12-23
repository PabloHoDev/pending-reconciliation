"use client";

import type { Equipe } from "@orvalia/db";
import { useId, useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import type { CAMPOS_DA_EQUIPE } from "@/lib/personas";
import { type CampoDaEquipe } from "@/lib/personas";
import type { ResultadoDaTela } from "@/servidor/edicao";
import type { ValoresDaEquipe } from "./campos-da-equipe";

/** Até 280 caracteres (ADR-0004, item 2); o servidor confere de novo. */
const TAMANHO_DA_OBSERVACAO = 280;

export interface PedidoDeEdicao {
  protocolo: string;
  campo: CampoDaEquipe;
  valor: string | null;
  versao: number;
}

type Chave = keyof ValoresDaEquipe;
const CHAVES: readonly Chave[] = ["analista", "estagio", "obs"];
const NOMES: Record<Chave, string> = {
  analista: "Analista",
  estagio: "Estágio",
  obs: "Observação",
};

/** O campo do protocolo por trás de cada chave da tela, por equipe (RN-09). */
const CAMPO: Record<Equipe, Record<Chave, CampoDaEquipe>> = {
  hub: { analista: "analistaHub", estagio: "estagioHub", obs: "obsHub" },
  central: { analista: "analistaCentral", estagio: "estagioCentral", obs: "obsCentral" },
} satisfies { [E in Equipe]: Record<Chave, (typeof CAMPOS_DA_EQUIPE)[E][number]> };

/** O valor como o servidor guarda: texto em branco limpa o campo. */
const normalizar = (valor: string | null): string | null =>
  valor === null || valor.trim() === "" ? null : valor.trim();

type Aviso = { tipo: "ok" | "erro"; texto: string };

/**
 * A edição dos três campos de uma equipe num protocolo (RN-09). A lista de estágios e de analistas vem do servidor,
 * e ele confere tudo de novo a cada pedido: esta tela só evita o pedido que já se sabe recusado.
 *
 * Os três campos dividem a `versao` do protocolo: "Salvar" manda só os que mudaram, um por vez, cada um sobre a
 * versão que o anterior devolveu. No conflito (alguém editou antes), a tela mostra o valor atual e pede para refazer.
 */
export function EdicaoDaEquipe({
  protocolo,
  equipe,
  valores,
  versao,
  analistas,
  estagios,
  acao,
}: {
  protocolo: string;
  equipe: Equipe;
  valores: ValoresDaEquipe;
  versao: number;
  analistas: readonly string[];
  estagios: readonly string[];
  acao: (pedido: PedidoDeEdicao) => Promise<ResultadoDaTela>;
}) {
  const id = useId();
  const [salvos, setSalvos] = useState(valores);
  const [rascunho, setRascunho] = useState<Record<Chave, string>>({
    analista: valores.analista ?? "",
    estagio: valores.estagio ?? "",
    obs: valores.obs ?? "",
  });
  const [versaoAtual, setVersaoAtual] = useState(versao);
  const [aviso, setAviso] = useState<Aviso>();
  const [salvando, iniciar] = useTransition();

  const mudados = CHAVES.filter((c) => normalizar(rascunho[c]) !== salvos[c]);

  function salvar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    iniciar(async () => {
      let versaoDaVez = versaoAtual;
      const novos = { ...salvos };
      for (const chave of mudados) {
        const valor = normalizar(rascunho[chave]);
        const r = await acao({
          protocolo,
          campo: CAMPO[equipe][chave],
          valor,
          versao: versaoDaVez,
        });
        if (r.ok) {
          versaoDaVez = r.versao;
          novos[chave] = valor;
          continue;
        }
        if (r.motivo === "conflito_de_versao" && "atual" in r && r.atual !== undefined) {
          const { valor: noBanco, versao: versaoNoBanco } = r.atual;
          versaoDaVez = versaoNoBanco;
          novos[chave] = noBanco;
          setRascunho((atual) => ({ ...atual, [chave]: noBanco ?? "" }));
          setAviso({
            tipo: "erro",
            texto: `${r.mensagem} ${NOMES[chave]} agora: ${noBanco === null ? "em branco" : `“${noBanco}”`}.`,
          });
        } else {
          setAviso({ tipo: "erro", texto: r.mensagem });
        }
        setSalvos(novos);
        setVersaoAtual(versaoDaVez);
        return;
      }
      setSalvos(novos);
      setVersaoAtual(versaoDaVez);
      setAviso({ tipo: "ok", texto: "Salvo." });
    });
  }

  const opcoes = (lista: readonly string[], atual: string | null) =>
    // O valor que já está no protocolo aparece mesmo fora da lista (analista que saiu da equipe), para a tela
    // mostrar o que está gravado. Escolher de novo um valor fora da lista o servidor recusa.
    atual !== null && !lista.includes(atual) ? [atual, ...lista] : lista;
  const rotulo = (chave: Chave) => `${NOMES[chave]} (${equipe === "hub" ? "hub" : "Central"})`;
  const classeDoCampo =
    "block h-8 w-full rounded-md border border-input bg-background px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <form
      onSubmit={salvar}
      className="w-56 space-y-1.5"
      aria-label={`Campos ${equipe === "hub" ? "do hub" : "da Central"} em ${protocolo}`}
    >
      <label className="block">
        <span className="sr-only">{rotulo("estagio")}</span>
        <select
          value={rascunho.estagio}
          onChange={(e) => setRascunho({ ...rascunho, estagio: e.target.value })}
          className={classeDoCampo}
        >
          <option value="">Sem estágio</option>
          {opcoes(estagios, salvos.estagio).map((e) => (
            <option key={e} value={e}>
              {e}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="sr-only">{rotulo("analista")}</span>
        <select
          value={rascunho.analista}
          onChange={(e) => setRascunho({ ...rascunho, analista: e.target.value })}
          className={classeDoCampo}
        >
          <option value="">Sem analista</option>
          {opcoes(analistas, salvos.analista).map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="sr-only">{rotulo("obs")}</span>
        <input
          type="text"
          value={rascunho.obs}
          maxLength={TAMANHO_DA_OBSERVACAO}
          placeholder="Observação"
          aria-describedby={`${id}-tamanho`}
          onChange={(e) => setRascunho({ ...rascunho, obs: e.target.value })}
          className={classeDoCampo}
        />
      </label>
      <div className="flex items-center justify-between gap-2">
        <span id={`${id}-tamanho`} className="text-[11px] text-muted-foreground tabular-nums">
          {rascunho.obs.length}/{TAMANHO_DA_OBSERVACAO}
        </span>
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={salvando || mudados.length === 0}
        >
          {salvando ? "Salvando…" : "Salvar"}
        </Button>
      </div>
      <p
        role="status"
        aria-live="polite"
        className={
          aviso?.tipo === "erro" ? "text-xs text-destructive" : "text-xs text-muted-foreground"
        }
      >
        {aviso?.texto}
      </p>
    </form>
  );
}
