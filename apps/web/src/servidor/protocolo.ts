import type { Destino, Fase, TransacaoDaCrp } from "@orvalia/db";
import { sql, type SQL } from "drizzle-orm";
import { PAPEL_DA_APLICACAO, type BancoDaAplicacao } from "./autorizacao.ts";

/**
 * A tela do protocolo (`/protocolos/[id]`, #130): os dados de agora e a linha do tempo das fases, um período do
 * histórico (SCD2, `crp.protocolos_historico`) por vez. As alterações campo a campo vêm da auditoria
 * (`consultarAlteracoes`, com o filtro do protocolo). O protocolo chega já conferido (`lerProtocolo`).
 */

export interface FichaDoProtocolo {
  protocolo: string;
  parceiro: string;
  regiao: string;
  praca: string;
  base: string;
  area: string | null;
  status: string | null;
  fase: Fase;
  destino: Destino;
  valor: number;
  dataDeposito: string;
  dataEntrada: string | null;
  dataInicio: string;
  dataConclusao: string | null;
  analistaHub: string | null;
  estagioHub: string | null;
  obsHub: string | null;
  analistaCentral: string | null;
  estagioCentral: string | null;
  obsCentral: string | null;
  versao: number;
}

/** Um período do histórico: o estado do protocolo de `de` até `ate` (exclusivo; nulo no período aberto). */
export interface PeriodoDoProtocolo {
  de: string;
  ate: string | null;
  area: string | null;
  status: string | null;
  fase: Fase;
  destino: Destino;
  /** A gravação que abriu o período; nula no período da implantação. */
  execucaoId: string | null;
}

async function linhas<T>(tx: TransacaoDaCrp, consulta: SQL): Promise<T[]> {
  const { rows } = await tx.execute(consulta);
  return rows as T[];
}

/** Os dados e a linha do tempo, ou nada quando o protocolo não está na CRP. */
export async function lerProtocoloDaCrp(
  db: BancoDaAplicacao,
  protocolo: string,
): Promise<{ ficha: FichaDoProtocolo; periodos: PeriodoDoProtocolo[] } | undefined> {
  return db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DA_APLICACAO}`));
    const [ficha] = await linhas<FichaDoProtocolo>(
      tx,
      sql`select p.protocolo, pc.nome as parceiro, p.regiao, p.praca, p.base::text as base, p.area::text as area,
            p.status::text as status, p.fase::text as fase, p.destino::text as destino, p.valor::float8 as valor,
            p.data_deposito::text as "dataDeposito", p.data_entrada::text as "dataEntrada",
            p.data_inicio::text as "dataInicio", p.data_conclusao::text as "dataConclusao",
            p.analista_hub as "analistaHub", p.estagio_hub as "estagioHub", p.obs_hub as "obsHub",
            p.analista_central as "analistaCentral", p.estagio_central as "estagioCentral",
            p.obs_central as "obsCentral", p.versao::int as versao
          from crp.protocolos p join crp.parceiros_carteira pc on pc.id = p.parceiro_id
          where p.protocolo = ${protocolo}`,
    );
    if (ficha === undefined) return undefined;
    const periodos = await linhas<PeriodoDoProtocolo>(
      tx,
      sql`select valido_de::text as de, valido_ate::text as ate, area::text as area, status::text as status,
            fase::text as fase, destino::text as destino, execucao_id::text as "execucaoId"
          from crp.protocolos_historico where protocolo = ${protocolo}
          order by valido_de, id`,
    );
    return { ficha: { ...ficha, valor: Number(ficha.valor) }, periodos };
  });
}
