import type { BancoDaCrp } from "@orvalia/db";
import { schema } from "@orvalia/db";
import { sql } from "drizzle-orm";
import { anomaliaDoDia } from "./defeitos.ts";
import { PAPEL_DO_SYNTH } from "./gravacao.ts";

/**
 * Quem confirma, no agendamento do ar, o pico de novos que o próprio gerador plantou (#249). Vai para
 * `audit.execucoes.anomalia_confirmada_por`: quem lê a execução sabe que não foi uma pessoa.
 */
export const CONFIRMACAO_DO_OPERADOR_SIMULADO =
  "Operador simulado do agendamento: pico de novos plantado pelo gerador (#249)";

/**
 * O operador simulado do demo (#249), como as equipes simuladas: no ar não há ninguém para confirmar todo dia útil o
 * pico que o gerador planta uma vez por mês para provar a trava de confirmação (seção 4, ADR-0007). Ele decide pela
 * verdade do gerador, que o motor não lê: a semente do ERP gravado e `anomaliaDoDia`, a mesma conta que plantou o
 * pico (e que o gabarito do dia registra). Confirma só a anomalia plantada; um volume fora do normal que o gerador
 * não explica continua esperando uma pessoa.
 *
 * Lê o calendário como `orv_synth`, e não o gabarito gravado, porque gabaritos gravados antes da Etapa 5 não têm o
 * campo da anomalia. Devolve o texto da confirmação, ou `null` quando o dia não tem anomalia plantada ou não é um
 * dia que o ERP já entregou.
 */
export async function confirmacaoDoOperadorSimulado(
  db: BancoDaCrp,
  dia: string,
): Promise<string | null> {
  const calendario = await db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DO_SYNTH}`));
    return (await tx.select().from(schema.calendario))[0];
  });
  if (calendario === undefined || dia < calendario.inicio || dia > calendario.diaNegocioAtual) {
    return null;
  }
  return anomaliaDoDia(calendario.semente, dia) === "pico_de_novos"
    ? CONFIRMACAO_DO_OPERADOR_SIMULADO
    : null;
}
