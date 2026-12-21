import { schema } from "@orvalia/db";
import type { ConexaoPGlite } from "@orvalia/db/client";

/**
 * Um mundo pequeno para os testes do servidor da aplicação: R03 e R05, um analista de hub por região, dois da
 * Central (um inativo) e um parceiro por região. Só código de teste importa este arquivo.
 */

export const DIA_DE_REFERENCIA = "2026-03-02";

export async function montarCenario(conexao: ConexaoPGlite): Promise<Record<string, number>> {
  const { db } = conexao;
  const { regioes, filiais, membrosEquipe, parceirosCarteira } = schema;
  await db.insert(regioes).values([
    { codigo: "R03", nome: "Região Três" },
    { codigo: "R05", nome: "Região Cinco" },
  ]);
  await db.insert(filiais).values([
    { codigo: "F003", regiao: "R03", cidade: "Cidade Três" },
    { codigo: "F005", regiao: "R05", cidade: "Cidade Cinco" },
  ]);
  const membros = await db
    .insert(membrosEquipe)
    .values([
      { nome: "Hub Três", equipe: "hub", regiao: "R03" },
      { nome: "Hub Cinco", equipe: "hub", regiao: "R05" },
      { nome: "Central Um", equipe: "central" },
      { nome: "Central Inativa", equipe: "central", ativo: false },
    ])
    .returning({ id: membrosEquipe.id, nome: membrosEquipe.nome });
  const id = (nome: string) => {
    const membro = membros.find((m) => m.nome === nome);
    if (membro === undefined) throw new Error(`Membro do cenário sem cadastro: ${nome}`);
    return membro.id;
  };
  const parceiros = await db
    .insert(parceirosCarteira)
    .values([
      {
        nome: "TRANSLUZ CARGAS LTDA",
        nomeNormalizado: "TRANSLUZ CARGAS LTDA",
        regiao: "R03",
        cidadeHub: "Cidade Três",
        analistaHubId: id("Hub Três"),
        analistaCentralId: id("Central Um"),
      },
      {
        nome: "ORLA_50% LOGISTICA",
        nomeNormalizado: "ORLA_50% LOGISTICA",
        regiao: "R05",
        cidadeHub: "Cidade Cinco",
        analistaHubId: id("Hub Cinco"),
        analistaCentralId: id("Central Um"),
      },
    ])
    .returning({ id: parceirosCarteira.id, regiao: parceirosCarteira.regiao });
  return Object.fromEntries(parceiros.map((p) => [p.regiao, p.id]));
}

/**
 * O dia de referência sem execução gravada: o dia da implantação, o `valido_de` dos períodos sem execução
 * (`analytics.dia_referencia`, migration `0008`).
 */
export async function fixarDiaDeReferencia(conexao: ConexaoPGlite, protocolo: string) {
  await conexao.client.query(
    `insert into crp.protocolos_historico (protocolo, area, status, destino, valido_de)
     select protocolo, area, status, destino, $2 from crp.protocolos where protocolo = $1`,
    [protocolo, DIA_DE_REFERENCIA],
  );
}
