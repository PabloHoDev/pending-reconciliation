import type { OrigemDeAlteracao, TransacaoDaCrp } from "@orvalia/db";
import { sql, type SQL } from "drizzle-orm";
import type { FiltrosDaAuditoria } from "../lib/auditoria.ts";
import type { Paginacao } from "../lib/paginacao.ts";
import { PAPEL_DA_APLICACAO, type BancoDaAplicacao } from "./autorizacao.ts";

/**
 * A trilha de auditoria (`audit.alteracoes`, #130): cada campo que o motor ou uma equipe alterou num protocolo, com o
 * antes, o depois, quem fez e quando. Os filtros chegam já conferidos (`lerFiltrosDaAuditoria`) e vão ao SQL como
 * parâmetro; a página sai do banco (`LIMIT`/`OFFSET`).
 */

/** O fuso do dia em que a alteração entrou na trilha, o do filtro de período. */
export const FUSO_DA_AUDITORIA = "America/Sao_Paulo";

export interface Alteracao {
  id: number;
  /** Quando entrou na trilha (ISO). */
  em: string;
  origem: OrigemDeAlteracao;
  /** Quem editou, na origem `usuario` ("persona X, IP com hash Y"). */
  usuario: string | null;
  /** A execução do motor, na origem `motor`, com o dia de negócio dela. */
  execucaoId: string | null;
  diaDeNegocio: string | null;
  protocolo: string;
  campo: string;
  antes: string | null;
  depois: string | null;
}

interface LinhaDaAlteracao {
  id: string;
  em_ms: number;
  origem: OrigemDeAlteracao;
  usuario: string | null;
  execucao_id: string | null;
  dia: string | null;
  protocolo: string;
  campo: string;
  antes: string | null;
  depois: string | null;
}

function condicoes(f: FiltrosDaAuditoria): SQL {
  const partes: SQL[] = [sql`true`];
  if (f.protocolo !== undefined) partes.push(sql`a.protocolo = ${f.protocolo}`);
  if (f.campo !== undefined) partes.push(sql`a.campo = ${f.campo}`);
  if (f.origem !== undefined) partes.push(sql`a.origem = ${f.origem}`);
  const dia = sql`(a.em at time zone ${FUSO_DA_AUDITORIA})::date`;
  if (f.de !== undefined) partes.push(sql`${dia} >= ${f.de}::date`);
  if (f.ate !== undefined) partes.push(sql`${dia} <= ${f.ate}::date`);
  return sql.join(partes, sql` and `);
}

async function linhas<T>(tx: TransacaoDaCrp, consulta: SQL): Promise<T[]> {
  const { rows } = await tx.execute(consulta);
  return rows as T[];
}

/** As alterações que passam nos filtros, da mais recente para a mais antiga, uma página por vez. */
export async function consultarAlteracoes(
  db: BancoDaAplicacao,
  filtros: FiltrosDaAuditoria,
  paginacao: Paginacao,
): Promise<{ linhas: Alteracao[]; total: number }> {
  return db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DA_APLICACAO}`));
    const onde = condicoes(filtros);
    const [contagem] = await linhas<{ n: number }>(
      tx,
      sql`select count(*)::int as n from audit.alteracoes a where ${onde}`,
    );
    const pagina = await linhas<LinhaDaAlteracao>(
      tx,
      sql`select a.id::text as id, (extract(epoch from a.em) * 1000)::float8 as em_ms, a.origem::text as origem,
            a.usuario, a.execucao_id::text as execucao_id, e.dia_negocio::text as dia, a.protocolo, a.campo,
            a.antes, a.depois
          from audit.alteracoes a left join audit.execucoes e on e.id = a.execucao_id
          where ${onde}
          order by a.em desc, a.id desc
          limit ${paginacao.tamanho} offset ${paginacao.deslocamento}`,
    );
    return {
      total: contagem?.n ?? 0,
      linhas: pagina.map((l) => ({
        id: Number(l.id),
        em: new Date(Number(l.em_ms)).toISOString(),
        origem: l.origem,
        usuario: l.usuario,
        execucaoId: l.execucao_id,
        diaDeNegocio: l.dia,
        protocolo: l.protocolo,
        campo: l.campo,
        antes: l.antes,
        depois: l.depois,
      })),
    };
  });
}
