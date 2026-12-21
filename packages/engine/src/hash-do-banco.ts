import { createHash } from "node:crypto";
import type { BancoDaCrp } from "@orvalia/db";
import { sql } from "drizzle-orm";

/**
 * O conteúdo de todas as tabelas de `crp`, `audit`, `raw` e `staging`, num hash, para os testes provarem que o
 * banco gravado não mudou sem querer (otimizações, #61) e que os dois drivers gravam o mesmo (ADR-0002). Ficam de
 * fora o que muda a cada rodada sem mudar o resultado: identificadores gerados (`uuid` e identidade), carimbos de
 * tempo e os tempos por etapa. As linhas entram ordenadas pelo próprio conteúdo, então a ordem de inserção não
 * importa.
 */
export async function hashDoBanco(db: BancoDaCrp): Promise<string> {
  const { rows: colunas } = await db.execute<{ tabela: string; coluna: string }>(sql`
    select c.table_schema || '.' || c.table_name as tabela, c.column_name as coluna
    from information_schema.columns c
    join information_schema.tables t using (table_schema, table_name)
    where c.table_schema in ('crp', 'audit', 'raw', 'staging') and t.table_type = 'BASE TABLE'
      and c.data_type <> 'uuid' and c.data_type not like 'timestamp%' and c.is_identity = 'NO'
      and c.column_name <> 'tempos_ms'
    order by 1, c.ordinal_position`);
  const porTabela = Map.groupBy(colunas, (c) => c.tabela);
  const hash = createHash("sha256");
  for (const [tabela, cols] of [...porTabela].sort(([a], [b]) => a.localeCompare(b))) {
    const lista = cols.map((c) => `'${c.coluna}', "${c.coluna}"`).join(", ");
    const { rows } = await db.execute<{ conteudo: string | null }>(
      sql.raw(`select string_agg(x, E'\\n' order by x) as conteudo
       from (select jsonb_build_object(${lista})::text as x from ${tabela}) t`),
    );
    hash.update(`${tabela}\n${rows[0]?.conteudo ?? ""}\n`);
  }
  return hash.digest("hex");
}
