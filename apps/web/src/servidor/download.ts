import { paraCsv, paraXlsx, type Planilha } from "../lib/exportacao.ts";
import {
  ABAS_DA_EXECUCAO,
  FORMATOS_DE_DOWNLOAD,
  lerIdDaExecucao,
  NOMES_DAS_ABAS,
  type AbaDaExecucao,
  type FormatoDeDownload,
} from "../lib/execucoes.ts";
import type { BancoDaAplicacao } from "./autorizacao.ts";
import type { ContextoDaRequisicao } from "./edicao.ts";
import { consultarAba, lerExecucao, type Execucao } from "./execucoes.ts";
import { chaveDoIp, consumir, SegredoDoLimiteInvalido } from "./limite.ts";

/**
 * O download da conferência de uma execução (#128): a pasta `.xlsx` com todas as abas ou o CSV de uma aba, sempre pela
 * exportação única (`lib/exportacao.ts`, ADR-0004, item 3). O servidor confere, nesta ordem:
 *
 * 1. o pedido no formato (id, formato e aba). Pedido malformado não gasta a cota de ninguém;
 * 2. o limite de taxa por IP (ADR-0004, item 1): a planilha inteira é a consulta mais pesada da aplicação;
 * 3. a execução existe.
 */

export interface RespostaDoDownload {
  status: number;
  cabecalhos: Record<string, string>;
  corpo: Uint8Array | string;
}

const TIPOS: Record<FormatoDeDownload, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv; charset=utf-8",
};

const texto = (
  status: number,
  mensagem: string,
  extras: Record<string, string> = {},
): RespostaDoDownload => ({
  status,
  cabecalhos: { "content-type": "text/plain; charset=utf-8", ...extras },
  corpo: mensagem,
});

async function planilhaDaAba(
  db: BancoDaAplicacao,
  execucao: Execucao,
  aba: AbaDaExecucao,
): Promise<Planilha> {
  const conteudo = await consultarAba(db, execucao, aba, null);
  return {
    nome: NOMES_DAS_ABAS[aba],
    colunas: conteudo.colunas.map((c) => c.titulo),
    // A aba sem dados nesta execução diz o porquê na primeira linha, em vez de chegar vazia.
    linhas: conteudo.indisponivel === undefined ? conteudo.linhas : [[conteudo.indisponivel]],
  };
}

export async function baixarExecucao(
  db: BancoDaAplicacao,
  pedido: { id: string; formato: string | null; aba: string | null },
  { ip, segredo, limite, agora }: ContextoDaRequisicao,
): Promise<RespostaDoDownload> {
  const id = lerIdDaExecucao(pedido.id);
  const formato = FORMATOS_DE_DOWNLOAD.find((f) => f === (pedido.formato ?? "xlsx"));
  const aba = ABAS_DA_EXECUCAO.find((a) => a === pedido.aba);
  if (id === undefined) return texto(404, "Execução não encontrada.");
  if (formato === undefined) return texto(400, "Formato desconhecido: use xlsx ou csv.");
  if (formato === "csv" && aba === undefined)
    return texto(400, "O CSV é de uma aba: diga qual em ?aba=.");

  let chave: string;
  try {
    chave = chaveDoIp(ip, segredo);
  } catch (e) {
    if (!(e instanceof SegredoDoLimiteInvalido)) throw e;
    return texto(503, "Download indisponível: o servidor está sem o segredo do limite de taxa.");
  }
  const consumo = await consumir(db, "download", chave, limite, agora);
  if (!consumo.permitido) {
    return texto(
      429,
      `Muitos downloads seguidos deste endereço. Tente de novo em ${consumo.tenteEmSegundos} s.`,
      { "retry-after": String(consumo.tenteEmSegundos) },
    );
  }

  const execucao = await lerExecucao(db, id);
  if (execucao === undefined) return texto(404, "Execução não encontrada.");

  const base = `conferencia-${execucao.dia}-${execucao.modo}-${execucao.id.slice(0, 8)}`;
  let corpo: Uint8Array;
  let arquivo: string;
  if (formato === "csv" && aba !== undefined) {
    corpo = paraCsv(await planilhaDaAba(db, execucao, aba));
    arquivo = `${base}-${aba}.csv`;
  } else {
    const planilhas: Planilha[] = [];
    for (const a of ABAS_DA_EXECUCAO) planilhas.push(await planilhaDaAba(db, execucao, a));
    corpo = paraXlsx(planilhas);
    arquivo = `${base}.xlsx`;
  }
  return {
    status: 200,
    cabecalhos: {
      "content-type": TIPOS[formato],
      "content-disposition": `attachment; filename="${arquivo}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
    corpo,
  };
}
