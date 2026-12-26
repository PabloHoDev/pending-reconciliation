import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { schema } from "@orvalia/db";
import type { BancoDaCrp } from "@orvalia/db";
import { eq, sql } from "drizzle-orm";
import { proximoDiaUtil } from "./calendario.ts";
import { defeitoDoDia, type DefeitoDoDia } from "./defeitos.ts";
import { retomarErp, type Repasse } from "./erp.ts";
import {
  guardarExtratoEntregue,
  inserirRepasses,
  numericParaCentavos,
  PAPEL_DO_SYNTH,
  type TransacaoDoSynth,
} from "./gravacao.ts";
import { gerarMundo } from "./mundo.ts";
import { retomarSimulacao, type ExtratoAnterior } from "./simulacao.ts";

type Banco = BancoDaCrp;

/** O banco não tem de onde avançar: falta o `npm run synth`, ou falta o extrato de que o dia precisa. */
export class AvancoRecusado extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = "AvancoRecusado";
  }
}

export interface ResumoAvanco {
  dia: string;
  arquivo: string;
  linhas: number;
  trava: DefeitoDoDia | null;
  novos: number;
  repassesNoErp: number;
}

/**
 * `npm run synth -- --advance` (#52): avança o ERP um dia útil a partir do estado gravado em `erp.*`, sem refazer o
 * aquecimento, e grava o extrato e o gabarito do dia na pasta `saida`, junto dos que já estão lá.
 *
 * O dia sai igual ao da simulação contínua (`npm run synth` com um dia a mais): o `retomarErp` devolve o ERP na
 * ordem dos sorteios, e o gabarito volta com o que a CRP já conhece, que também sai do banco:
 *
 * - a carga inicial é a carteira que entrou no ERP antes do `inicio` do calendário (quem saiu do ERP não volta
 *   para o extrato, então não importa ao funil);
 * - os protocolos novos são os `novos` de todos os gabaritos gravados.
 *
 * O extrato velho (seção 4) repete o extrato do dia anterior, lido da caixa de saída do ERP
 * (`erp.extrato_entregue`, #139), e não da pasta `saida`: no ar, o disco de uma rodada não chega à seguinte. O extrato
 * do dia substitui o anterior na caixa, na mesma transação.
 *
 * Tudo roda numa transação como `orv_synth`, com o calendário travado (`for update`): dois avanços ao mesmo tempo
 * não simulam o mesmo dia. Os arquivos são escritos antes do `commit`; se a gravação falhar, o próximo avanço
 * escreve de novo os mesmos arquivos, porque o dia é reprodutível.
 */
export async function avancarSynth(
  db: Banco,
  saida: string,
  progresso: (mensagem: string) => void = () => {},
): Promise<ResumoAvanco> {
  const { calendario, defeitosProgramados, gabaritos, repasses } = schema;
  return db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DO_SYNTH}`));
    const [cal] = await tx.select().from(calendario).for("update");
    if (!cal) {
      throw new AvancoRecusado(
        "O ERP ainda não foi simulado: rode `npm run synth` antes de avançar um dia.",
      );
    }
    const dia = proximoDiaUtil(cal.diaNegocioAtual);
    // O operador pode ter programado um defeito para o dia (#133): ele vale no lugar do sorteio da semente.
    const [programado] = await tx
      .select({ defeito: defeitosProgramados.defeito })
      .from(defeitosProgramados)
      .where(eq(defeitosProgramados.dia, dia));
    const defeito = programado?.defeito ?? defeitoDoDia(cal.semente, dia);
    const programados = new Map(programado ? [[dia, programado.defeito]] : []);

    let anterior: ExtratoAnterior | null = null;
    if (defeito === "extrato_velho") anterior = await lerExtratoAnterior(tx, cal);

    progresso(`Lendo o ERP de ${cal.diaNegocioAtual} (semente ${cal.semente})…`);
    const linhas = await tx.select().from(repasses);
    if (linhas.length === 0) {
      throw new AvancoRecusado("O ERP não tem repasses: rode `npm run synth` de novo.");
    }
    const mundo = gerarMundo(cal.semente);
    const carteira = new Set(mundo.carteira.map((p) => p.codigo));
    const erp = retomarErp(
      mundo,
      cal.diaNegocioAtual,
      linhas.map((l): Repasse => ({
        protocolo: l.protocolo,
        parceiro: l.parceiro,
        nomeDigitado: l.nomeDigitado,
        area: l.area,
        status: l.status,
        valorCentavos: numericParaCentavos(l.valor),
        dataDeposito: l.dataDeposito,
        dataEntrada: l.dataEntrada,
        travado: l.travado,
        sementeRuido: l.sementeRuido,
        reabreEm: l.reabreEm,
        diasNoFim: l.diasNoFim,
      })),
    );

    const conhecidos = new Set(
      linhas
        .filter((l) => carteira.has(l.parceiro) && l.dataEntrada < cal.inicio)
        .map((l) => l.protocolo),
    );
    const novos = await tx.execute<{ protocolo: string }>(
      sql`select jsonb_array_elements_text(gabarito -> 'novos') as protocolo from erp.gabaritos`,
    );
    for (const { protocolo } of novos.rows) conhecidos.add(protocolo);

    progresso(`Simulando ${dia}…`);
    const simulado = retomarSimulacao(mundo, erp, { conhecidos, anterior, programados }).avancar();

    const pastaExtratos = join(saida, "extratos");
    const pastaGabaritos = join(saida, "gabaritos");
    await mkdir(pastaExtratos, { recursive: true });
    await mkdir(pastaGabaritos, { recursive: true });
    await writeFile(join(pastaExtratos, simulado.arquivo), simulado.csv);
    await writeFile(
      join(pastaGabaritos, simulado.arquivo.replace(/^EXR_/, "GAB_").replace(/\.csv$/, ".json")),
      `${JSON.stringify(simulado.gabarito, null, 2)}\n`,
    );

    progresso("Gravando o ERP no banco…");
    await tx.delete(repasses);
    await inserirRepasses(tx, erp);
    await tx.update(calendario).set({ diaNegocioAtual: dia }).where(eq(calendario.id, cal.id));
    if (defeito && !programado) await tx.insert(defeitosProgramados).values({ dia, defeito });
    await guardarExtratoEntregue(tx, { dia, arquivo: simulado.arquivo, csv: simulado.csv });
    await tx
      .insert(gabaritos)
      .values({ dia, arquivo: simulado.arquivo, gabarito: simulado.gabarito });

    return {
      dia,
      arquivo: simulado.arquivo,
      linhas: simulado.gabarito.linhas,
      trava: simulado.gabarito.trava,
      novos: simulado.gabarito.novos.length,
      repassesNoErp: erp.repasses.size,
    };
  });
}

/** O extrato do último dia simulado, como foi entregue (`erp.extrato_entregue`), e quantas linhas o gabarito contou. */
async function lerExtratoAnterior(
  tx: TransacaoDoSynth,
  cal: { diaNegocioAtual: string },
): Promise<ExtratoAnterior> {
  const [gabarito] = await tx
    .select({ linhas: sql<number>`(${schema.gabaritos.gabarito} ->> 'linhas')::int` })
    .from(schema.gabaritos)
    .where(eq(schema.gabaritos.dia, cal.diaNegocioAtual));
  const [entregue] = await tx
    .select({ csv: schema.extratoEntregue.csv })
    .from(schema.extratoEntregue)
    .where(eq(schema.extratoEntregue.dia, cal.diaNegocioAtual));
  if (!gabarito || !entregue || entregue.csv === "") {
    throw new AvancoRecusado(
      `O próximo dia repete o extrato anterior (extrato velho), mas o extrato de ${cal.diaNegocioAtual} não está ` +
        "em erp.extrato_entregue ou não tem gabarito no banco. Rode `npm run synth` de novo para refazer o período.",
    );
  }
  return { csv: entregue.csv, linhas: gabarito.linhas };
}

/** O extrato da caixa de saída do ERP, escrito em arquivo para o motor (`npm run synth -- --exportar`, #139). */
export interface ExtratoExportado {
  dia: string;
  arquivo: string;
  caminho: string;
}

/**
 * Escreve o último extrato entregue (`erp.extrato_entregue`) em `saida/extratos/`, com o nome que o ERP lhe deu. É
 * como o motor o recebe numa rodada que não foi a do avanço: no ar, gravar o dia pela tela do operador é um disparo
 * separado do avanço (#133, #139). Lê como `orv_synth`; o motor continua sem ler `erp.*`.
 */
export async function exportarExtratoEntregue(db: Banco, saida: string): Promise<ExtratoExportado> {
  const entregue = await db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${PAPEL_DO_SYNTH}`));
    return (await tx.select().from(schema.extratoEntregue))[0];
  });
  if (!entregue) {
    throw new AvancoRecusado(
      "O ERP ainda não entregou nenhum extrato: rode `npm run synth`, ou o seed, antes de exportar.",
    );
  }
  const pasta = join(saida, "extratos");
  await mkdir(pasta, { recursive: true });
  const caminho = join(pasta, entregue.arquivo);
  await writeFile(caminho, entregue.csv);
  return { dia: entregue.dia, arquivo: entregue.arquivo, caminho };
}
