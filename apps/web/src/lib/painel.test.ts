import { RESULTADOS_DO_FUNIL } from "@orvalia/db";
import { METRICAS_DE_VOLUME } from "@orvalia/engine";
import { describe, expect, it } from "vitest";
import {
  degrausDoFunil,
  enderecoDaExecucao,
  NOMES_DAS_METRICAS,
  NOMES_DO_FUNIL,
} from "./painel.ts";

describe("funil do painel (#127)", () => {
  it("RN-01: cada filtro tira o que barrou, e o que sobra no fim são os novos", () => {
    const etapas = RESULTADOS_DO_FUNIL.map((resultado) => ({
      resultado,
      linhas:
        { parceiro_fora_da_carteira: 6, ja_acompanhado: 31, repetido: 1, novo: 12 }[
          resultado as string
        ] ?? 0,
    }));
    const degraus = degrausDoFunil(50, etapas);
    expect(degraus[0]).toMatchObject({
      resultado: "parceiro_fora_da_carteira",
      linhas: 6,
      restantes: 44,
    });
    expect(degraus.find((d) => d.resultado === "ja_acompanhado")?.restantes).toBe(13);
    expect(degraus.at(-1)).toMatchObject({ resultado: "novo", linhas: 12, restantes: 12 });
  });

  it("tem um nome para cada motivo e cada métrica", () => {
    expect(Object.keys(NOMES_DO_FUNIL).sort()).toEqual([...RESULTADOS_DO_FUNIL].sort());
    expect(Object.keys(NOMES_DAS_METRICAS).sort()).toEqual(Object.keys(METRICAS_DE_VOLUME).sort());
  });

  it("a anomalia leva à execução do dia (#128)", () => {
    expect(enderecoDaExecucao("0b5e7c1a-0000-4000-8000-000000000000")).toBe(
      "/execucoes/0b5e7c1a-0000-4000-8000-000000000000",
    );
  });
});
