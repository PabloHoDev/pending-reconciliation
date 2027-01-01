import { z } from "../lib/zod.ts";
import { PRAZO_DO_GITHUB_MS } from "./github.ts";
import { autorizarOperador, type SessaoDoOperador } from "./operador.ts";

/**
 * As ações do operador que rodam o gerador, o motor ou a restauração (ADR-0014) não rodam na aplicação: ela dispara os
 * mesmos workflows do agendamento (`workflow_dispatch`), que rodam no environment `production` com o papel certo de
 * cada passo (ADR-0004, item 7). Assim o login da aplicação não recebe `orv_engine` nem `orv_synth`, a gravação pega a
 * mesma trava do agendamento (ADR-0008) e nada depende do tempo de uma função serverless (#141).
 *
 * O token (`ORV_ACOES_TOKEN`) é um fine-grained token só deste repositório, com permissão só de Actions (escrita).
 */

export const REPOSITORIO_DAS_ACOES = "PabloHoDev/pending-reconciliation";

export const ACOES_DO_OPERADOR = ["avancar", "gravar", "restaurar"] as const;
export type AcaoDoOperador = (typeof ACOES_DO_OPERADOR)[number];

export interface Workflow {
  titulo: string;
  descricao: string;
  arquivo: string;
  entradas: Record<string, string>;
}

/** O contrato com os workflows da Etapa 7 (#139 e #140): arquivo e entradas do `workflow_dispatch`. */
export const WORKFLOWS: Record<AcaoDoOperador, Workflow> = {
  avancar: {
    titulo: "Avançar o ERP um dia",
    descricao:
      "O gerador simula o próximo dia útil e exporta o extrato (synth --advance), como orv_synth.",
    arquivo: "agendamento.yml",
    entradas: { etapa: "avancar" },
  },
  gravar: {
    titulo: "Gravar o dia",
    descricao:
      "O motor grava o extrato do dia na CRP e atualiza o painel, como orv_engine, com a trava da gravação.",
    arquivo: "agendamento.yml",
    entradas: { etapa: "gravar" },
  },
  restaurar: {
    titulo: "Restaurar agora",
    descricao:
      "O banco do demo volta ao branch seed: somem as edições dos visitantes e o calendário volta ao dia do seed.",
    arquivo: "restauracao.yml",
    entradas: {},
  },
};

export type ResultadoDoDespacho = { ok: true; mensagem: string } | { ok: false; mensagem: string };

export async function despacharWorkflow(
  acao: AcaoDoOperador,
  token: string | undefined,
  buscar: typeof fetch = fetch,
  extras: Record<string, string> = {},
): Promise<ResultadoDoDespacho> {
  const workflow = WORKFLOWS[acao];
  if (!token?.trim()) {
    return {
      ok: false,
      mensagem: "Ação indisponível: o servidor está sem o token dos workflows (ORV_ACOES_TOKEN).",
    };
  }
  let status: number;
  try {
    const resposta = await buscar(
      `https://api.github.com/repos/${REPOSITORIO_DAS_ACOES}/actions/workflows/${workflow.arquivo}/dispatches`,
      {
        method: "POST",
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${token.trim()}`,
          "content-type": "application/json",
          "user-agent": "orvalia-crp",
          "x-github-api-version": "2022-11-28",
        },
        body: JSON.stringify({ ref: "main", inputs: { ...workflow.entradas, ...extras } }),
        redirect: "error",
        signal: AbortSignal.timeout(PRAZO_DO_GITHUB_MS),
      },
    );
    status = resposta.status;
  } catch {
    // O pedido pode ter chegado antes do corte (prazo ou queda da conexão): repetir sem conferir dispararia duas vezes.
    return {
      ok: false,
      mensagem:
        "O GitHub não respondeu, mas o disparo pode ter acontecido. Confira a aba Actions do repositório antes de tentar de novo.",
    };
  }
  if (status === 204 || status === 200) {
    return {
      ok: true,
      mensagem: `${workflow.titulo}: disparado. Acompanhe a execução na aba Actions do repositório.`,
    };
  }
  if (status === 404) {
    return {
      ok: false,
      mensagem: `O workflow ${workflow.arquivo} ainda não existe na main: ele chega com o agendamento da Etapa 7.`,
    };
  }
  if (status === 401 || status === 403) {
    return {
      ok: false,
      mensagem: "O token dos workflows não tem permissão para disparar o Actions.",
    };
  }
  if (status === 422) {
    return {
      ok: false,
      mensagem: `O workflow ${workflow.arquivo} não aceita o disparo manual com estas entradas.`,
    };
  }
  return { ok: false, mensagem: `O GitHub recusou o disparo (HTTP ${status}).` };
}

/** O motivo que o operador escreve para gravar um dia com o volume fora do normal (#109): texto de uma linha. */
const MOTIVO_DA_CONFIRMACAO = z
  .string()
  .trim()
  .min(10, "Diga por que o volume está certo, em pelo menos 10 caracteres.")
  .max(120, "O motivo tem até 120 caracteres.")
  .refine((m) => !/\p{Cc}/u.test(m), "O motivo é uma linha só, sem caractere de controle.");

/**
 * A confirmação que vai ao workflow (`confirmar_anomalia`, até 200 caracteres) e dali ao
 * `audit.execucoes.anomalia_confirmada_por`. Quem confirma vem da sessão conferida, nunca do formulário.
 */
export function confirmacaoDoOperador(operador: SessaoDoOperador, motivo: string): string {
  return `${operador.login} (GitHub ${operador.githubId}): ${motivo}`;
}

/**
 * A ação pedida pela tela: confere o operador aqui, na própria ação, e só então dispara. Ação fora da lista é recusada
 * sem chegar ao GitHub. Gravar aceita o motivo da confirmação de anomalia (#109, #139): o workflow repassa ao motor
 * `--confirmar-anomalia` com a conta do operador e o motivo.
 */
export async function executarAcaoDoOperador(
  sessao: SessaoDoOperador | undefined,
  operadorId: string | undefined,
  entrada: unknown,
  token: string | undefined,
  buscar: typeof fetch = fetch,
  motivo: unknown = undefined,
): Promise<ResultadoDoDespacho> {
  const autorizacao = autorizarOperador(sessao, operadorId);
  if (!autorizacao.ok) return autorizacao;
  const acao = ACOES_DO_OPERADOR.find((a) => a === entrada);
  if (acao === undefined) return { ok: false, mensagem: "Ação desconhecida." };
  const texto = typeof motivo === "string" ? motivo.trim() : "";
  if (texto === "") return despacharWorkflow(acao, token, buscar);
  if (acao !== "gravar") {
    return { ok: false, mensagem: "A confirmação de anomalia só vale para gravar o dia." };
  }
  const lido = MOTIVO_DA_CONFIRMACAO.safeParse(texto);
  if (!lido.success) {
    return { ok: false, mensagem: lido.error.issues[0]?.message ?? "Motivo inválido." };
  }
  return despacharWorkflow(acao, token, buscar, {
    confirmar_anomalia: confirmacaoDoOperador(autorizacao.operador, lido.data),
  });
}
