import { schema } from "@orvalia/db";
import type { ConexaoPGlite } from "@orvalia/db/client";
import { sql } from "drizzle-orm";
import type { DefeitoDoDia } from "./defeitos.ts";
import type { Erp } from "./erp.ts";
import type { Gabarito } from "./gabarito.ts";
import type { Mundo } from "./mundo.ts";

type Banco = ConexaoPGlite["db"];

/** O papel que grava o ERP simulado: lê, escreve e apaga em `erp.*` e não alcança mais nada (menor privilégio). */
export const PAPEL_DO_SYNTH = "orv_synth";

/** Linhas por `INSERT`: 4 mil repasses × 12 colunas fica longe do limite de 65 mil parâmetros do Postgres. */
const LOTE = 4000;

export interface EstadoParaGravar {
  mundo: Mundo;
  erp: Erp;
  inicio: string;
  defeitos: { dia: string; defeito: DefeitoDoDia }[];
  gabaritos: Gabarito[];
}

/** `81240` centavos → `"812.40"`, sem passar por ponto flutuante. */
export function centavosParaNumeric(centavos: number): string {
  const abs = Math.abs(centavos);
  return `${centavos < 0 ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/**
 * Grava o ERP simulado no schema `erp`, substituindo o que havia, numa transação só: ou o banco fica com o mundo
 * novo inteiro, ou com o antigo. Rodar duas vezes com a mesma semente e o mesmo período deixa o banco igual. Grava
 * como `orv_synth`, que não alcança `crp`, `audit`, `raw` nem `staging`.
 */
export async function gravarErp(db: Banco, estado: EstadoParaGravar): Promise<void> {
  const { calendario, defeitosProgramados, gabaritos, parceirosErp, repasses } = schema;
  await db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DO_SYNTH}`));
    // Os filhos antes do pai, por causa da chave estrangeira do repasse para o parceiro.
    await tx.delete(repasses);
    await tx.delete(parceirosErp);
    await tx.delete(defeitosProgramados);
    await tx.delete(gabaritos);
    await tx.delete(calendario);

    await tx.insert(calendario).values({
      semente: estado.mundo.semente,
      inicio: estado.inicio,
      diaNegocioAtual: estado.erp.dia,
    });
    const parceiros = [...estado.mundo.carteira, ...estado.mundo.fora].map((p) => ({
      codigo: p.codigo,
      nome: p.nome,
    }));
    for (let i = 0; i < parceiros.length; i += LOTE) {
      await tx.insert(parceirosErp).values(parceiros.slice(i, i + LOTE));
    }

    const linhas = [...estado.erp.repasses.values()].map((r) => ({
      protocolo: r.protocolo,
      parceiro: r.parceiro,
      nomeDigitado: r.nomeDigitado,
      area: r.area,
      status: r.status,
      valor: centavosParaNumeric(r.valorCentavos),
      dataDeposito: r.dataDeposito,
      dataEntrada: r.dataEntrada,
      travado: r.travado,
      sementeRuido: r.sementeRuido,
      reabreEm: r.reabreEm,
      diasNoFim: r.diasNoFim,
    }));
    for (let i = 0; i < linhas.length; i += LOTE) {
      await tx.insert(repasses).values(linhas.slice(i, i + LOTE));
    }

    if (estado.defeitos.length > 0) await tx.insert(defeitosProgramados).values(estado.defeitos);
    if (estado.gabaritos.length > 0) {
      await tx
        .insert(gabaritos)
        .values(estado.gabaritos.map((g) => ({ dia: g.dia, arquivo: g.arquivo, gabarito: g })));
    }
  });
}
