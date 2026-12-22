import { bancoDaAplicacao } from "@/servidor/banco";
import { baixarExecucao } from "@/servidor/download";
import { contextoDaRequisicao } from "@/servidor/limite-da-requisicao";

/**
 * Download da conferência (#128): `?formato=xlsx` (todas as abas, o padrão) ou `?formato=csv&aba=…`. O pedido é
 * conferido e limitado por IP em `baixarExecucao`.
 */
export async function GET(
  requisicao: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  const busca = new URL(requisicao.url).searchParams;
  const resposta = await baixarExecucao(
    await bancoDaAplicacao(),
    { id, formato: busca.get("formato"), aba: busca.get("aba") },
    await contextoDaRequisicao("download"),
  );
  return new Response(resposta.corpo as BodyInit, {
    status: resposta.status,
    headers: resposta.cabecalhos,
  });
}
