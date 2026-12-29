import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste, TIMEOUT_BANCO_MS } from "@orvalia/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { lerDiasSemGravacao } from "./execucoes.ts";

/**
 * Os dias úteis sem gravação (#250): recusados pelas travas ou pelo volume, com erro ou sem tentativa, cada um com o
 * motivo e a gravação seguinte, que trouxe o movimento dele. As execuções entram direto em `audit.execucoes`.
 */

let conexao: ConexaoPGlite;

const ANOMALIA = {
  historico: 20,
  anomala: true,
  metricas: {
    novos: {
      volume: 79,
      jaAvaliado: 0,
      porDiaUtil: 79,
      mediana: 30,
      mad: 3,
      score: 10.5,
      limiteInferior: 12.2,
      limiteSuperior: 47.8,
      anomalo: true,
    },
  },
};

async function execucao(
  dia: string,
  situacao: string,
  codigo: number | null,
  anomalia: object | null = null,
  modo = "gravacao",
) {
  await conexao.client.query(
    `insert into audit.execucoes
       (dia_negocio, modo, situacao, codigo_saida, versao_motor, versao_regras, anomalia, terminada_em)
     values ($1, $2, $3, $4, 'teste', 'teste', $5, now())`,
    [dia, modo, situacao, codigo, anomalia === null ? null : JSON.stringify(anomalia)],
  );
}

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
}, TIMEOUT_BANCO_MS);

beforeEach(async () => {
  await conexao.client.query("delete from audit.execucoes");
}, TIMEOUT_BANCO_MS);

afterAll(() => conexao?.fechar());

describe("dias úteis sem gravação (#250)", () => {
  it("sem gravação nenhuma, não há lacuna", async () => {
    await execucao("2026-03-23", "recusada", 2);
    expect(await lerDiasSemGravacao(conexao.db)).toEqual([]);
  });

  it(
    "seção 4: cada dia útil sem gravação vem com o motivo e a gravação que o cobriu",
    async () => {
      await execucao("2026-03-20", "gravada", 0); // sexta
      await execucao("2026-03-23", "recusada", 2); // segunda: extrato velho
      await execucao("2026-03-24", "gravada", 0);
      await execucao("2026-03-25", "erro", 1);
      await execucao("2026-03-26", "gravada", 0);
      // 27/03 ninguém tentou gravar; 30/03 foi gravado.
      await execucao("2026-03-30", "gravada", 0);
      // 31/03: recusado pelo volume, e a simulação do dia não conta.
      await execucao("2026-03-31", "simulada", 0, null, "simulacao");
      await execucao("2026-03-31", "recusada", 4, ANOMALIA);

      const dias = await lerDiasSemGravacao(conexao.db);
      expect(dias.map((d) => [d.dia, d.motivo, d.cobertoPor?.dia ?? null])).toEqual([
        ["2026-03-23", "trava", "2026-03-24"],
        ["2026-03-25", "erro", "2026-03-26"],
        ["2026-03-27", "nao_tentada", "2026-03-30"],
        ["2026-03-31", "volume", null],
      ]);
      expect(dias.at(-1)?.detalhe).toBe(
        "Recusado pelo volume fora do normal, sem confirmação (novos: 79 por dia útil, faixa normal de 12,2 a 47,8).",
      );
      expect(dias.find((d) => d.motivo === "nao_tentada")?.execucaoId).toBeNull();
      expect(dias[0]?.execucaoId).not.toBeNull();
    },
    TIMEOUT_BANCO_MS,
  );

  it(
    "o dia recusado e depois gravado com a confirmação não é lacuna, e o fim de semana nunca é",
    async () => {
      await execucao("2026-01-16", "gravada", 0); // sexta
      await execucao("2026-01-19", "recusada", 4, ANOMALIA); // segunda: o pico
      await execucao("2026-01-19", "gravada", 0, ANOMALIA);
      expect(await lerDiasSemGravacao(conexao.db)).toEqual([]);
    },
    TIMEOUT_BANCO_MS,
  );
});
