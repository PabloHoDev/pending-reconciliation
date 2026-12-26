import { schema } from "@orvalia/db";
import type { BancoDaCrp } from "@orvalia/db";
import { sql } from "drizzle-orm";
import type { DefeitoDoDia } from "./defeitos.ts";
import type { Erp } from "./erp.ts";
import type { Gabarito } from "./gabarito.ts";
import type { Mundo } from "./mundo.ts";

type Banco = BancoDaCrp;

/** O papel que grava o ERP simulado: lê, escreve e apaga em `erp.*` e não alcança mais nada (menor privilégio). */
export const PAPEL_DO_SYNTH = "orv_synth";

/** Linhas por `INSERT`: 4 mil repasses × 12 colunas fica longe do limite de 65 mil parâmetros do Postgres. */
const LOTE = 4000;

/** O extrato como o ERP o entregou: o dia, o nome do arquivo e o CSV inteiro. */
export interface ExtratoEntregue {
  dia: string;
  arquivo: string;
  csv: string;
}

export interface EstadoParaGravar {
  mundo: Mundo;
  erp: Erp;
  inicio: string;
  defeitos: { dia: string; defeito: DefeitoDoDia }[];
  gabaritos: Gabarito[];
  /** O último extrato do período, para a caixa de saída do ERP (`erp.extrato_entregue`, #139). */
  ultimoExtrato: ExtratoEntregue | null;
}

/** `81240` centavos → `"812.40"`, sem passar por ponto flutuante. */
export function centavosParaNumeric(centavos: number): string {
  const abs = Math.abs(centavos);
  return `${centavos < 0 ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** `"812.40"` (o `numeric` do banco) → `81240` centavos, o inverso de `centavosParaNumeric`. */
export function numericParaCentavos(texto: string): number {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(texto);
  if (!m) throw new RangeError(`Valor fora do formato numeric: "${texto}"`);
  const centavos = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0"));
  return m[1] === "-" ? -centavos : centavos;
}

/** A transação de uma gravação do ERP. */
export type TransacaoDoSynth = Parameters<Parameters<Banco["transaction"]>[0]>[0];

/**
 * Troca o extrato da caixa de saída do ERP (`erp.extrato_entregue`, #139): fica só o último entregue. Roda na
 * transação de quem grava o ERP, já como `orv_synth`.
 */
export async function guardarExtratoEntregue(
  tx: TransacaoDoSynth,
  extrato: ExtratoEntregue,
): Promise<void> {
  await tx.delete(schema.extratoEntregue);
  await tx.insert(schema.extratoEntregue).values(extrato);
}

/** Grava todos os repasses do ERP em `erp.repasses`, em lotes. A tabela precisa estar vazia. */
export async function inserirRepasses(tx: TransacaoDoSynth, erp: Erp): Promise<void> {
  const linhas = [...erp.repasses.values()].map((r) => ({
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
    await tx.insert(schema.repasses).values(linhas.slice(i, i + LOTE));
  }
}

/**
 * Grava o ERP simulado no schema `erp`, substituindo o que havia, numa transação só: ou o banco fica com o mundo
 * novo inteiro, ou com o antigo. Rodar duas vezes com a mesma semente e o mesmo período deixa o banco igual. Grava
 * como `orv_synth`, que não alcança `crp`, `audit`, `raw` nem `staging`.
 */
export async function gravarErp(db: Banco, estado: EstadoParaGravar): Promise<void> {
  const { calendario, defeitosProgramados, extratoEntregue, gabaritos, parceirosErp, repasses } =
    schema;
  await db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DO_SYNTH}`));
    // Os filhos antes do pai, por causa da chave estrangeira do repasse para o parceiro.
    await tx.delete(repasses);
    await tx.delete(parceirosErp);
    await tx.delete(defeitosProgramados);
    await tx.delete(gabaritos);
    await tx.delete(extratoEntregue);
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

    await inserirRepasses(tx, estado.erp);

    if (estado.defeitos.length > 0) await tx.insert(defeitosProgramados).values(estado.defeitos);
    if (estado.gabaritos.length > 0) {
      await tx
        .insert(gabaritos)
        .values(estado.gabaritos.map((g) => ({ dia: g.dia, arquivo: g.arquivo, gabarito: g })));
    }
    if (estado.ultimoExtrato) await tx.insert(extratoEntregue).values(estado.ultimoExtrato);
  });
}
