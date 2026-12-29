import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste, TIMEOUT_BANCO_MS } from "@orvalia/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { descreverVolumesForaDoNormal, diaEsperandoConfirmacao } from "./execucoes.ts";

/**
 * O dia recusado pelo volume fora do normal (#109) aparece ao operador até ser gravado com a confirmação ou até o ERP
 * avançar (#236). As execuções entram direto em `audit.execucoes`, com o JSON da anomalia que o motor grava.
 */

let conexao: ConexaoPGlite;

const ANOMALIA = {
  historico: 20,
  anomala: true,
  metricas: {
    novos: {
      volume: 102,
      porDiaUtil: 102,
      mediana: 30,
      mad: 6,
      score: 8,
      limiteInferior: 12.2,
      limiteSuperior: 47.8,
      anomalo: true,
    },
    concluidos: {
      volume: 40,
      porDiaUtil: 40,
      mediana: 38,
      mad: 5,
      score: 0.3,
      limiteInferior: 20,
      limiteSuperior: 56,
      anomalo: false,
    },
  },
};

async function execucao(dia: string, situacao: string, codigo: number, anomalia: object | null) {
  await conexao.client.query(
    `insert into audit.execucoes
       (dia_negocio, modo, situacao, codigo_saida, versao_motor, versao_regras, anomalia, terminada_em,
        anomalia_confirmada_por)
     values ($1, 'gravacao', $2, $3, 'teste', 'teste', $4, now(), $5)`,
    [
      dia,
      situacao,
      codigo,
      anomalia === null ? null : JSON.stringify(anomalia),
      situacao === "gravada" ? "operador (GitHub 1): volume conferido no ERP" : null,
    ],
  );
}

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
}, TIMEOUT_BANCO_MS);

beforeEach(async () => {
  await conexao.client.query("delete from audit.execucoes");
}, TIMEOUT_BANCO_MS);

afterAll(() => conexao?.fechar());

describe("dia esperando a confirmação de anomalia (#236)", () => {
  it("descreve só os volumes fora da faixa, como o motor", () => {
    expect(descreverVolumesForaDoNormal(ANOMALIA)).toBe(
      "novos: 102 por dia útil, faixa normal de 12,2 a 47,8",
    );
    expect(descreverVolumesForaDoNormal(null)).toBe("");
  });

  it("mostra o dia atual do ERP recusado pelo volume", async () => {
    await execucao("2026-03-31", "recusada", 4, ANOMALIA);
    const dia = await diaEsperandoConfirmacao(conexao.db, "2026-03-31");
    expect(dia).toMatchObject({
      dia: "2026-03-31",
      volumes: "novos: 102 por dia útil, faixa normal de 12,2 a 47,8",
    });
    expect(dia?.execucaoId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("some depois da gravação confirmada", async () => {
    await execucao("2026-03-31", "recusada", 4, ANOMALIA);
    await execucao("2026-03-31", "gravada", 0, ANOMALIA);
    expect(await diaEsperandoConfirmacao(conexao.db, "2026-03-31")).toBeUndefined();
  });

  it("some quando o ERP avança: o movimento entra no dia seguinte (ADR-0007)", async () => {
    await execucao("2026-03-31", "recusada", 4, ANOMALIA);
    expect(await diaEsperandoConfirmacao(conexao.db, "2026-04-01")).toBeUndefined();
  });

  it("não confunde a recusa pelas travas (código 2) com a do volume", async () => {
    await execucao("2026-03-31", "recusada", 2, null);
    expect(await diaEsperandoConfirmacao(conexao.db, "2026-03-31")).toBeUndefined();
  });

  it("sem ERP simulado, não há dia", async () => {
    expect(await diaEsperandoConfirmacao(conexao.db, null)).toBeUndefined();
  });
});
