import { describe, expect, it } from "vitest";
import type { Sessao } from "../lib/personas.ts";
import { SegredoDaSessaoInvalido, VALIDADE_DA_SESSAO_MS, abrir, selar } from "./selo.ts";

const SEGREDO = "segredo-de-teste-com-mais-de-32-caracteres!!";
const OUTRO = "outro-segredo-de-teste-com-mais-de-32-caract";
const AGORA = Date.UTC(2026, 0, 5, 12);
const HUB: Sessao = { persona: "hub", regiao: "R03", emitidaEm: AGORA };

/** Troca um caractere do meio do selo por outro válido em base64url. */
function adulterar(selado: string, posicao: number): string {
  const c = selado[posicao]!;
  return selado.slice(0, posicao) + (c === "A" ? "B" : "A") + selado.slice(posicao + 1);
}

describe("sessão selada (ADR-0004, item 4)", () => {
  it("abre o que selou, com persona, região e emissão", () => {
    expect(abrir(selar(HUB, SEGREDO), SEGREDO, AGORA)).toEqual(HUB);
    const central: Sessao = { persona: "central", emitidaEm: AGORA };
    expect(abrir(selar(central, SEGREDO), SEGREDO, AGORA)).toEqual(central);
  });

  it("o conteúdo não fica legível no cookie", () => {
    const selado = selar(HUB, SEGREDO);
    expect(selado).toMatch(/^v1\.[A-Za-z0-9_-]+$/);
    const bruto = Buffer.from(selado.slice(3), "base64url").toString("latin1");
    expect(bruto).not.toContain("R03");
    expect(bruto).not.toContain("hub");
  });

  it("cada selo é diferente, mesmo para a mesma sessão (IV novo)", () => {
    expect(selar(HUB, SEGREDO)).not.toBe(selar(HUB, SEGREDO));
  });

  it("cookie adulterado em qualquer posição é recusado", () => {
    const selado = selar(HUB, SEGREDO);
    // O último caractere pode carregar só bits de preenchimento do base64url, que a decodificação descarta.
    for (let i = 3; i < selado.length - 1; i++) {
      expect(abrir(adulterar(selado, i), SEGREDO, AGORA), `posição ${i}`).toBeUndefined();
    }
  });

  it("cookie de outro segredo, cortado, sem versão ou em branco é recusado", () => {
    const selado = selar(HUB, SEGREDO);
    expect(abrir(selado, OUTRO, AGORA)).toBeUndefined();
    expect(abrir(selado.slice(0, 20), SEGREDO, AGORA)).toBeUndefined();
    expect(abrir(selado.slice(3), SEGREDO, AGORA)).toBeUndefined();
    expect(abrir(`v2.${selado.slice(3)}`, SEGREDO, AGORA)).toBeUndefined();
    expect(abrir("", SEGREDO, AGORA)).toBeUndefined();
    expect(abrir("v1.", SEGREDO, AGORA)).toBeUndefined();
  });

  it("vale por 8 horas e nada antes da emissão", () => {
    const selado = selar(HUB, SEGREDO);
    expect(abrir(selado, SEGREDO, AGORA + VALIDADE_DA_SESSAO_MS)).toEqual(HUB);
    expect(abrir(selado, SEGREDO, AGORA + VALIDADE_DA_SESSAO_MS + 1)).toBeUndefined();
    expect(abrir(selado, SEGREDO, AGORA - 30_000)).toEqual(HUB);
    expect(abrir(selado, SEGREDO, AGORA - 5 * 60_000)).toBeUndefined();
  });

  it("não sela sessão incoerente: hub sem região, Central com região, região inexistente", () => {
    const incoerentes = [
      { persona: "hub", emitidaEm: AGORA },
      { persona: "hub", regiao: "R99", emitidaEm: AGORA },
      { persona: "operador", emitidaEm: AGORA },
    ];
    for (const sessao of incoerentes) {
      expect(() => selar(sessao as unknown as Sessao, SEGREDO)).toThrow();
    }
    // A região a mais numa sessão da Central é descartada: a Central não tem região.
    const comRegiao = { persona: "central", regiao: "R03", emitidaEm: AGORA } as unknown as Sessao;
    expect(abrir(selar(comRegiao, SEGREDO), SEGREDO, AGORA)).toEqual({
      persona: "central",
      emitidaEm: AGORA,
    });
  });

  it("sem SESSION_SECRET (ou curto), não sela nem abre cookie; sem cookie, é visitante", () => {
    expect(() => selar(HUB, undefined)).toThrow(SegredoDaSessaoInvalido);
    expect(() => selar(HUB, "curto")).toThrow(SegredoDaSessaoInvalido);
    expect(() => abrir("v1.qualquer", undefined, AGORA)).toThrow(SegredoDaSessaoInvalido);
    expect(abrir(undefined, undefined, AGORA)).toBeUndefined();
  });
});
