import { describe, expect, it } from "vitest";
import { criarAleatorio } from "./aleatorio.ts";
import { ehDiaUtil, proximoDiaUtil } from "./calendario.ts";
import { anomaliaDoDia, aplicarDefeitosDeLinha, defeitoDoDia, filtrarExtrato } from "./defeitos.ts";
import { COLUNAS_EXR, type LinhaComVerdade, type LinhaExr } from "./extrato.ts";
import { anoDaData, valorLegivel } from "./gabarito.ts";

function diasUteisDoMes(mes: string): string[] {
  const dias: string[] = [];
  let d = `${mes}-01`;
  if (!ehDiaUtil(d)) d = proximoDiaUtil(d);
  for (; d.startsWith(mes); d = proximoDiaUtil(d)) dias.push(d);
  return dias;
}

function extrato(n: number): LinhaComVerdade[] {
  return Array.from({ length: n }, (_, i) => ({
    parceiro: i % 10 === 0 ? "P-CARTEIRA" : "P-FORA",
    linha: {
      ...Object.fromEntries(COLUNAS_EXR.map((c) => [c, "x"])),
      PROTOCOLO: `RP-2026-${String(i).padStart(7, "0")}`,
      AREA: "TRIAGEM_FINANCEIRA",
      STATUS: "ABERTO",
      VALOR: "1.234,56",
      DATA_DEPOSITO: "29/02/2028",
      DATA_EXTRATO: "03/02/2026",
    } as LinhaExr,
  }));
}

describe("defeitos do dia (seção 4)", () => {
  it.each(["2026-01", "2026-02", "2026-03", "2026-06"])(
    "%s tem exatamente um extrato filtrado e um velho, nunca no primeiro dia útil",
    (mes) => {
      const dias = diasUteisDoMes(mes);
      const defeitos = dias.map((d) => defeitoDoDia(42, d));
      expect(defeitos.filter((d) => d === "extrato_filtrado")).toHaveLength(1);
      expect(defeitos.filter((d) => d === "extrato_velho")).toHaveLength(1);
      expect(defeitos[0]).toBeNull();
    },
  );

  it("depende só da semente e do dia", () => {
    expect(defeitoDoDia(42, "2026-01-22")).toBe(defeitoDoDia(42, "2026-01-22"));
    const dias = diasUteisDoMes("2026-01");
    expect(dias.map((d) => defeitoDoDia(42, d))).not.toEqual(dias.map((d) => defeitoDoDia(7, d)));
    expect(defeitoDoDia(42, "2026-01-10")).toBeNull(); // sábado
  });

  it.each(["2026-01", "2026-02", "2026-03", "2026-06"])(
    "%s tem um pico de novos (anomalia de volume), fora dos defeitos do dia e do primeiro dia útil",
    (mes) => {
      for (const semente of [42, 7]) {
        const dias = diasUteisDoMes(mes);
        const picos = dias.filter((d) => anomaliaDoDia(semente, d) === "pico_de_novos");
        expect(picos).toHaveLength(1);
        expect(defeitoDoDia(semente, picos[0]!)).toBeNull();
        expect(picos[0]).not.toBe(dias[0]);
      }
    },
  );

  it("o pico de novos depende só da semente e do dia", () => {
    const dias = diasUteisDoMes("2026-02");
    expect(dias.map((d) => anomaliaDoDia(42, d))).not.toEqual(dias.map((d) => anomaliaDoDia(7, d)));
    expect(anomaliaDoDia(42, "2026-01-10")).toBeNull(); // sábado
  });

  it("o extrato filtrado tem 3 mil linhas, na ordem original", () => {
    const linhas = extrato(10_000);
    const filtradas = filtrarExtrato(criarAleatorio(1), linhas);
    expect(filtradas).toHaveLength(3000);
    const indices = filtradas.map((l) => Number(l.linha.PROTOCOLO.slice(-7)));
    expect(indices).toEqual([...indices].sort((a, b) => a - b));
  });
});

describe("defeitos de linha", () => {
  const original = extrato(2000);
  const { linhas, defeitos } = aplicarDefeitosDeLinha(
    criarAleatorio(3),
    original,
    new Set(["P-CARTEIRA"]),
  );
  const porProtocolo = new Map(linhas.map((l) => [l.linha.PROTOCOLO, l.linha]));

  it("não altera o extrato original", () => {
    expect(original.every((l) => l.linha.AREA === "TRIAGEM_FINANCEIRA")).toBe(true);
  });

  it("cada linha leva no máximo um defeito", () => {
    expect(new Set(defeitos.map((d) => d.protocolo)).size).toBe(defeitos.length);
  });

  it("o repetido acrescenta uma cópia idêntica; os outros não mudam o tamanho", () => {
    const repetidos = defeitos.filter((d) => d.defeito === "repetido");
    expect(linhas).toHaveLength(original.length + repetidos.length);
    for (const { protocolo } of repetidos) {
      const copias = linhas.filter((l) => l.linha.PROTOCOLO === protocolo);
      expect(copias).toHaveLength(2);
      expect(copias[0]).toEqual(copias[1]);
    }
  });

  it("RN-08: área ou status em branco ficam vazios", () => {
    for (const d of defeitos) {
      if (d.defeito === "area_em_branco") expect(porProtocolo.get(d.protocolo)!.AREA).toBe("");
      if (d.defeito === "status_em_branco") expect(porProtocolo.get(d.protocolo)!.STATUS).toBe("");
    }
  });

  it("data inválida e valor ilegível são mesmo ilegíveis", () => {
    for (const d of defeitos) {
      const linha = porProtocolo.get(d.protocolo)!;
      if (d.defeito === "data_invalida") expect(anoDaData(linha.DATA_DEPOSITO)).toBeNull();
      if (d.defeito === "valor_ilegivel") expect(valorLegivel(linha.VALOR)).toBe(false);
    }
  });

  it("RN-01: ano futuro é uma data válida no ano seguinte ao do extrato", () => {
    const futuros = defeitos.filter((d) => d.defeito === "ano_futuro");
    for (const d of futuros) {
      expect(porProtocolo.get(d.protocolo)!.DATA_DEPOSITO).toBe("28/02/2027");
    }
  });

  it("todos os tipos aparecem numa amostra grande, metade na carteira", () => {
    const muitos = aplicarDefeitosDeLinha(
      criarAleatorio(4),
      extrato(5000),
      new Set(["P-CARTEIRA"]),
    );
    const varios = [...Array(20)].flatMap(
      (_, i) =>
        aplicarDefeitosDeLinha(criarAleatorio(100 + i), extrato(500), new Set(["P-CARTEIRA"]))
          .defeitos,
    );
    const tipos = new Set([...muitos.defeitos, ...varios].map((d) => d.defeito));
    expect(tipos.size).toBe(6);
    const naCarteira = varios.filter((d) => Number(d.protocolo.slice(-7)) % 10 === 0).length;
    expect(naCarteira / varios.length).toBeGreaterThan(0.35);
  });
});
