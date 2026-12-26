import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { lerCsv } from "./csv.testutil.ts";
import { COLUNAS_EXR } from "./extrato.ts";
import { RESULTADOS_DO_FUNIL } from "./gabarito.ts";
import { gerarMundo } from "./mundo.ts";
import { chaveDeNome } from "./nomes.ts";
import { criarSimulacao, type DiaSimulado } from "./simulacao.ts";
import { DIAS_EM_CACHE, simulacaoDeReferencia } from "./testing.ts";

const TIMEOUT_MS = 300_000;
/** De 05/01 a 30/01/2026: pega o extrato filtrado (22/01) e o velho (29/01) da semente 42. */
const DIAS = 20;

const mundo = gerarMundo(42);
let cargaInicial: string[];
const dias: DiaSimulado[] = [];
/**
 * Um extrato de cada vez na memória: os 20 já quebrados em campos são ~22 milhões de textos, e eram eles que levavam
 * este processo a ~1,8 GB (#54). Os testes percorrem os dias em ordem, então guardar o último basta.
 */
let ultimoLido: { dia: string; linhas: string[][] } | null = null;
const ler = (d: DiaSimulado) => {
  if (ultimoLido?.dia !== d.dia) ultimoLido = { dia: d.dia, linhas: lerCsv(d.csv) };
  return ultimoLido.linhas;
};

const resumo = (d: DiaSimulado) =>
  createHash("sha256").update(d.csv).update(JSON.stringify(d.gabarito)).digest("hex");

beforeAll(() => {
  const sim = criarSimulacao(mundo, "2026-01-05");
  cargaInicial = sim.cargaInicial;
  for (let i = 0; i < DIAS; i++) {
    const dia = sim.avancar();
    dias.push(dia);
  }
}, TIMEOUT_MS);

const normais = () => dias.filter((d) => d.gabarito.trava === null);

describe("reprodutibilidade", () => {
  it(
    "a mesma semente gera os mesmos extratos e gabaritos",
    () => {
      const outra = criarSimulacao(mundo, "2026-01-05");
      for (let i = 0; i < 2; i++) expect(resumo(outra.avancar())).toBe(resumo(dias[i]!));
    },
    TIMEOUT_MS,
  );

  it(
    "a simulação de referência que os outros testes leem (testing.ts) é a do gerador",
    async () => {
      const ref = await simulacaoDeReferencia(DIAS_EM_CACHE);
      expect(ref.cargaInicial).toEqual(cargaInicial);
      expect(ref.dias).toHaveLength(DIAS_EM_CACHE);
      ref.dias.forEach((d, i) => {
        expect(resumo(d), d.dia).toBe(resumo(dias[i]!));
        expect(d.eventos, d.dia).toEqual(dias[i]!.eventos);
      });
    },
    TIMEOUT_MS,
  );

  it(
    "os extratos da semente 42 não mudam sem querer",
    () => {
      // Mudou o gerador de propósito? Confira os novos extratos e atualize este hash no mesmo commit.
      const todos = createHash("sha256");
      for (const d of dias) todos.update(resumo(d));
      expect(todos.digest("hex")).toBe(
        "a4bba081f49965a8a69cb023136ac4af914a641ae4842be56439e1778180ade7",
      );
    },
    TIMEOUT_MS,
  );
});

describe("o arquivo", () => {
  it("tem o cabeçalho de 27 colunas e uma linha por linha do gabarito", () => {
    for (const d of dias) {
      const linhas = ler(d);
      expect(linhas[0]).toEqual([...COLUNAS_EXR]);
      expect(linhas.length - 1, d.dia).toBe(d.gabarito.linhas);
      expect(
        linhas.every((l) => l.length === 27),
        d.dia,
      ).toBe(true);
      expect(d.arquivo).toBe(`EXR_${d.dia.replaceAll("-", "")}.csv`);
    }
  });

  it("cada defeito está na linha que o gabarito diz", () => {
    for (const d of normais()) {
      const linhas = ler(d);
      for (const defeito of d.gabarito.defeitos) {
        const campos = linhas[defeito.linha]!;
        expect(campos[0], `${d.dia} ${defeito.defeito}`).toBe(defeito.protocolo);
        if (defeito.defeito === "area_em_branco") expect(campos[2]).toBe("");
        if (defeito.defeito === "status_em_branco") expect(campos[3]).toBe("");
      }
    }
  });
});

describe("travas (seção 4)", () => {
  it("o extrato filtrado tem menos de 20 mil linhas e o motor deve recusá-lo", () => {
    const filtrado = dias.find((d) => d.gabarito.trava === "extrato_filtrado")!;
    expect(filtrado.dia).toBe("2026-01-22");
    expect(filtrado.gabarito.linhas).toBeLessThan(20_000);
    expect(filtrado.gabarito.novos).toEqual([]);
  });

  it("o extrato velho é o arquivo do dia útil anterior, com a data dele", () => {
    const i = dias.findIndex((d) => d.gabarito.trava === "extrato_velho");
    const velho = dias[i]!;
    expect(velho.dia).toBe("2026-01-29");
    expect(velho.csv).toBe(dias[i - 1]!.csv);
    expect(lerCsv(velho.csv)[1]![COLUNAS_EXR.indexOf("DATA_EXTRATO")]).toBe("28/01/2026");
  });

  it("os outros dias têm mais de 20 mil linhas e a data do próprio dia", () => {
    for (const d of normais()) {
      expect(d.gabarito.linhas).toBeGreaterThan(20_000);
      const [, dia, mes, ano] = /(\d{2})\/(\d{2})\/(\d{4})/.exec(
        ler(d)[1]![COLUNAS_EXR.indexOf("DATA_EXTRATO")]!,
      )!;
      expect(`${ano}-${mes}-${dia}`).toBe(d.dia);
    }
  });
});

describe("anomalia de volume (seção 4)", () => {
  it("o gabarito marca o pico de novos do mês, num dia normal, com o triplo dos novos", () => {
    const picos = dias.filter((d) => d.gabarito.anomalia !== null);
    expect(picos.map((d) => [d.dia, d.gabarito.anomalia])).toEqual([
      ["2026-01-19", "pico_de_novos"],
    ]);
    const comuns = normais().filter((d) => d.gabarito.anomalia === null);
    const media = comuns.reduce((s, d) => s + d.gabarito.novos.length, 0) / comuns.length;
    expect(picos[0]!.gabarito.trava).toBeNull();
    expect(picos[0]!.gabarito.novos.length).toBeGreaterThan(2 * media);
  });
});

describe("gabarito do funil", () => {
  it("conta cada linha uma vez e todos os resultados aparecem no período", () => {
    const vistos = new Set<string>();
    for (const d of normais()) {
      const { funil } = d.gabarito;
      expect(Object.values(funil).reduce((s, n) => s + n, 0)).toBe(d.gabarito.linhas);
      for (const r of RESULTADOS_DO_FUNIL) if (funil[r] > 0) vistos.add(r);
    }
    expect([...vistos].sort()).toEqual([...RESULTADOS_DO_FUNIL].sort());
  });

  it("RN-01: poucas dezenas de novos por dia, nunca o mesmo protocolo duas vezes", () => {
    const todos = normais().flatMap((d) => d.gabarito.novos);
    expect(new Set(todos).size).toBe(todos.length);
    expect(todos.length / normais().length).toBeGreaterThan(10);
    expect(todos.length / normais().length).toBeLessThan(60);
    for (const p of todos) expect(cargaInicial).not.toContain(p);
  });

  it("RN-01: o novo é da carteira e está no funil quando o arquivo é relido", () => {
    const d = normais().at(-1)!;
    const carteira = new Set(mundo.carteira.map((p) => chaveDeNome(p.nome)));
    const novos = new Set(d.gabarito.novos);
    const linhas = ler(d)
      .slice(1)
      .filter((l) => novos.has(l[0]!));
    expect(linhas.length).toBeGreaterThan(0);
    for (const [, parceiro, area, status, , deposito] of linhas) {
      expect(carteira.has(chaveDeNome(parceiro!))).toBe(true);
      expect(area).toMatch(/^(TRIAGEM_FINANCEIRA|APOIO_RELACIONAMENTO|RELACIONAMENTO_PARCEIRO)$/);
      expect(status).toMatch(/^(ABERTO|RECUSADO)$/);
      expect(deposito!.slice(6)).toBe("2026");
    }
  });

  it("RN-11: cada parecido desconhecido gera aviso em todos os dias; o conhecido, não (#180)", () => {
    const desconhecidos = mundo.fora.filter((p) => p.parecidoCom !== null && !p.conhecidoPelaCrp);
    const conhecido = mundo.fora.find((p) => p.parecidoCom !== null && p.conhecidoPelaCrp)!;
    const esperadas = new Set(desconhecidos.map((p) => chaveDeNome(p.nome)));
    // A fila do cadastro do demo tem vários nomes em todo dia: a primeira decisão não a esvazia.
    for (const dia of normais()) {
      const chaves = new Set(
        dia.gabarito.avisos.parceiroParecido.map((a) => chaveDeNome(a.parceiro)),
      );
      expect(chaves).toEqual(esperadas);
      expect(chaves.has(chaveDeNome(conhecido.nome))).toBe(false);
    }
  });

  it("a carga inicial é a carteira presente no ERP antes do primeiro dia", () => {
    expect(cargaInicial.length).toBeGreaterThan(1000);
    expect(new Set(cargaInicial).size).toBe(cargaInicial.length);
  });
});
