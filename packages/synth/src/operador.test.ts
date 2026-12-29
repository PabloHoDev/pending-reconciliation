import { schema } from "@orvalia/db";
import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste, TIMEOUT_BANCO_MS } from "@orvalia/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { anomaliaDoDia } from "./defeitos.ts";
import { CONFIRMACAO_DO_OPERADOR_SIMULADO, confirmacaoDoOperadorSimulado } from "./operador.ts";

/** Os dias da semente 42 em março e abril de 2026 (#248): o pico de 31/03 e o dia comum seguinte. */
const PICO = "2026-03-31";
const COMUM = "2026-04-01";

let conexao: ConexaoPGlite;

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
  // O ERP gravado da semente 42, já no dia seguinte ao pico.
  await conexao.db
    .insert(schema.calendario)
    .values({ semente: 42, inicio: "2026-01-05", diaNegocioAtual: COMUM });
}, TIMEOUT_BANCO_MS);

afterAll(() => conexao?.fechar());

describe("operador simulado do agendamento (#249)", () => {
  it("os dias do teste são o pico plantado da semente 42 e um dia comum", () => {
    expect(anomaliaDoDia(42, PICO)).toBe("pico_de_novos");
    expect(anomaliaDoDia(42, COMUM)).toBeNull();
  });

  it(
    "seção 4: confirma o pico que o gerador plantou, pela semente do ERP gravado",
    async () => {
      expect(await confirmacaoDoOperadorSimulado(conexao.db, PICO)).toBe(
        CONFIRMACAO_DO_OPERADOR_SIMULADO,
      );
    },
    TIMEOUT_BANCO_MS,
  );

  it(
    "seção 4: não confirma o volume fora do normal que o gerador não explica, nem um dia que o ERP não entregou",
    async () => {
      expect(await confirmacaoDoOperadorSimulado(conexao.db, COMUM)).toBeNull();
      // 23/04 é o pico de abril, mas o ERP ainda está em 01/04; e 19/01 de 2025 é antes do início.
      expect(anomaliaDoDia(42, "2026-04-23")).toBe("pico_de_novos");
      expect(await confirmacaoDoOperadorSimulado(conexao.db, "2026-04-23")).toBeNull();
      expect(await confirmacaoDoOperadorSimulado(conexao.db, "2025-01-19")).toBeNull();
    },
    TIMEOUT_BANCO_MS,
  );

  it("a confirmação diz que não foi uma pessoa e cabe no limite da tela e do workflow", () => {
    expect(CONFIRMACAO_DO_OPERADOR_SIMULADO).toMatch(/^Operador simulado/);
    expect(CONFIRMACAO_DO_OPERADOR_SIMULADO.length).toBeGreaterThanOrEqual(10);
    expect(CONFIRMACAO_DO_OPERADOR_SIMULADO.length).toBeLessThanOrEqual(120);
  });
});
