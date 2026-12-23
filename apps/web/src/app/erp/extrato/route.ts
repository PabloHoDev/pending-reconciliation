import { bancoDaAplicacao } from "@/servidor/banco";
import { baixarExtrato } from "@/servidor/erp";
import { contextoDaRequisicao } from "@/servidor/limite-da-requisicao";

/** Download do extrato de um dia (`?dia=AAAA-MM-DD`), conferido e limitado por IP em `baixarExtrato` (#134). */
export async function GET(requisicao: Request): Promise<Response> {
  const dia = new URL(requisicao.url).searchParams.get("dia");
  const resposta = await baixarExtrato(
    await bancoDaAplicacao(),
    { dia },
    await contextoDaRequisicao("download"),
  );
  return new Response(resposta.corpo as BodyInit, {
    status: resposta.status,
    headers: resposta.cabecalhos,
  });
}
