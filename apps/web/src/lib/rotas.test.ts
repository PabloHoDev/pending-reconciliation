import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROTAS, rotaAtiva } from "./rotas.ts";

describe("rotas da navegação", () => {
  it("cobre as telas de docs/telas.md, seção 2, menos as de detalhe", () => {
    const telas = readFileSync(new URL("../../../../docs/telas.md", import.meta.url), "utf8");
    const doDocumento = [...telas.matchAll(/^\| `(\/[^`]*)`/gm)]
      .map((m) => m[1]!)
      .filter((rota) => !rota.includes("["));
    expect(ROTAS.map((r) => r.href).sort()).toEqual(doDocumento.sort());
  });

  it("marca a rota mais específica", () => {
    expect(rotaAtiva("/")?.href).toBe("/");
    expect(rotaAtiva("/execucoes/simular")?.href).toBe("/execucoes/simular");
    expect(rotaAtiva("/execucoes/42")?.href).toBe("/execucoes");
    expect(rotaAtiva("/painelzinho")).toBeUndefined();
  });
});
