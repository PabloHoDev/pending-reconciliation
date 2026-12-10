import { criarSimulacao, gerarMundo, RESULTADOS_DO_FUNIL as DO_GABARITO } from "@orvalia/synth";
import type { DiaSimulado } from "@orvalia/synth";
import { beforeAll, describe, expect, it } from "vitest";
import type { LinhaTipada } from "./extrato.ts";
import { lerExtrato } from "./extrato.ts";
import {
  aplicarFunil,
  classificarLinha,
  RESULTADOS_DO_FUNIL,
  type ContextoDoFunil,
  type Funil,
} from "./funil.ts";
import { normalizarNome } from "./normalizar.ts";

const CONTEXTO: ContextoDoFunil = {
  carteira: new Set(["TRANSLUZ CARGAS LTDA"]),
  anoDaBase: 2026,
  conhecidos: new Set(["RP-2026-0000900"]),
};

const tipada = (extra: Partial<LinhaTipada> = {}): LinhaTipada => ({
  linha: 1,
  protocolo: "RP-2026-0000001",
  parceiro: "Transluz Cargas Ltda.",
  parceiroNormalizado: "TRANSLUZ CARGAS LTDA",
  area: "TRIAGEM_FINANCEIRA",
  status: "ABERTO",
  valorCentavos: 81240,
  dataDeposito: "2026-02-03",
  dataEntrada: "2026-02-05",
  problemas: [],
  ...extra,
});

const classificar = (extra: Partial<LinhaTipada>, jaNovos: ReadonlySet<string> = new Set()) =>
  classificarLinha(tipada(extra), CONTEXTO, jaNovos);

describe("classificarLinha", () => {
  it("RN-01: linha da carteira, no funil, do ano da base e nunca vista é novo", () => {
    expect(classificar({})).toBe("novo");
  });

  it.each([
    ["parceiro de fora", { parceiroNormalizado: "OUTRA EMPRESA SA" }],
    ["parceiro em branco", { parceiro: null, parceiroNormalizado: null }],
  ])("RN-01 item 1: %s fica de fora", (_caso, extra) => {
    expect(classificar(extra)).toBe("parceiro_fora_da_carteira");
  });

  it.each([
    ["AUDITORIA", { area: "AUDITORIA" as const }],
    ["em branco", { area: null }],
  ])("RN-01 item 2: área %s não está no funil", (_caso, extra) => {
    expect(classificar(extra)).toBe("area_fora_do_funil");
  });

  it("RN-01 item 2: as três áreas de entrada passam", () => {
    for (const area of ["TRIAGEM_FINANCEIRA", "APOIO_RELACIONAMENTO", "RELACIONAMENTO_PARCEIRO"]) {
      expect(classificar({ area: area as LinhaTipada["area"] })).toBe("novo");
    }
  });

  it.each([
    ["ENCERRADO", { status: "ENCERRADO" as const }],
    ["em branco", { status: null }],
  ])("RN-01 item 3: status %s não está no funil", (_caso, extra) => {
    expect(classificar(extra)).toBe("status_fora_do_funil");
  });

  it("RN-01 item 3: RECUSADO também entra", () => {
    expect(classificar({ status: "RECUSADO" })).toBe("novo");
  });

  it("RN-01 item 4: data ilegível não entra, e o motivo é a própria data", () => {
    expect(classificar({ dataDeposito: null })).toBe("data_deposito_invalida");
  });

  it("RN-01 item 4: ano anterior à base é backlog; ano futuro não tem base", () => {
    expect(classificar({ dataDeposito: "2025-12-31" })).toBe("backlog");
    expect(classificar({ dataDeposito: "2027-01-02" })).toBe("ano_sem_base");
  });

  it("RN-01 item 5: protocolo que já está em algum destino não entra de novo", () => {
    expect(classificar({ protocolo: "RP-2026-0000900" })).toBe("ja_acompanhado");
  });

  it("RN-01 item 5: sem protocolo não dá para conferir os destinos", () => {
    expect(classificar({ protocolo: null })).toBe("protocolo_invalido");
  });

  it("RN-01 item 6: a cópia de um protocolo que entrou hoje é repetida", () => {
    expect(classificar({}, new Set(["RP-2026-0000001"]))).toBe("repetido");
  });

  it("RN-01 item 7: sem valor legível o protocolo não nasce", () => {
    expect(classificar({ valorCentavos: null })).toBe("valor_ilegivel");
  });

  it("RN-01: a linha recebe o primeiro motivo que a barra, na ordem dos filtros", () => {
    expect(classificar({ area: "AUDITORIA", status: null, valorCentavos: null })).toBe(
      "area_fora_do_funil",
    );
    expect(classificar({ dataDeposito: "2025-03-01", protocolo: "RP-2026-0000900" })).toBe(
      "backlog",
    );
  });
});

describe("aplicarFunil", () => {
  it("RN-01: devolve o motivo de cada linha, a contagem, os novos e os avisos", () => {
    const funil = aplicarFunil(
      [
        tipada({ linha: 1 }),
        tipada({ linha: 2, protocolo: "RP-2026-0000002", dataDeposito: "2027-01-04" }),
        tipada({ linha: 3 }),
        tipada({ linha: 4, protocolo: "RP-2026-0000003", parceiroNormalizado: "X" }),
      ],
      CONTEXTO,
    );
    expect(funil.linhas.map((l) => l.resultado)).toEqual([
      "novo",
      "ano_sem_base",
      "repetido",
      "parceiro_fora_da_carteira",
    ]);
    expect(funil.novos.map((l) => l.linha)).toEqual([1]);
    expect(funil.avisos.anoSemBase).toEqual(["RP-2026-0000002"]);
    expect(funil.contagem).toMatchObject({
      novo: 1,
      ano_sem_base: 1,
      repetido: 1,
      parceiro_fora_da_carteira: 1,
      backlog: 0,
    });
  });

  it("RN-01 item 6: se a primeira ocorrência não entrou, a cópia é julgada pelos mesmos filtros", () => {
    const funil = aplicarFunil(
      [tipada({ linha: 1, valorCentavos: null }), tipada({ linha: 2 })],
      CONTEXTO,
    );
    expect(funil.linhas.map((l) => l.resultado)).toEqual(["valor_ilegivel", "novo"]);
  });

  it("usa os mesmos resultados do gabarito, na mesma ordem, mais o protocolo inválido", () => {
    expect(RESULTADOS_DO_FUNIL.filter((r) => r !== "protocolo_invalido")).toEqual([...DO_GABARITO]);
  });
});

describe("contra o gabarito do gerador (semente 42)", () => {
  const TIMEOUT_MS = 180_000;
  const DIAS = 10;
  const mundo = gerarMundo(42);
  const dias: { simulado: DiaSimulado; funil: Funil | null }[] = [];

  beforeAll(() => {
    const sim = criarSimulacao(mundo, "2026-01-05");
    // O motor tem a própria memória: começa na carga inicial e só soma o que ele mesmo criou.
    const conhecidos = new Set(sim.cargaInicial);
    const contexto: ContextoDoFunil = {
      carteira: new Set(mundo.carteira.map((p) => normalizarNome(p.nome))),
      anoDaBase: 2026,
      conhecidos,
    };
    for (let i = 0; i < DIAS; i++) {
      const simulado = sim.avancar();
      // Dia travado: o arquivo é recusado antes do funil (seção 4), que não roda.
      if (simulado.gabarito.trava !== null) {
        dias.push({ simulado, funil: null });
        continue;
      }
      const funil = aplicarFunil(lerExtrato(simulado.csv).linhas, contexto);
      for (const l of funil.novos) if (l.protocolo !== null) conhecidos.add(l.protocolo);
      dias.push({ simulado, funil });
    }
  }, TIMEOUT_MS);

  const aceitos = () => dias.flatMap((d) => (d.funil === null ? [] : [{ ...d, funil: d.funil }]));

  it("RN-01: conta em cada resultado o mesmo que o gabarito, dia a dia", () => {
    expect(aceitos().length).toBeGreaterThan(0);
    for (const { simulado, funil } of aceitos()) {
      const { protocolo_invalido, ...resto } = funil.contagem;
      expect(protocolo_invalido, simulado.dia).toBe(0);
      expect(resto, simulado.dia).toEqual(simulado.gabarito.funil);
    }
  });

  it("RN-01: cria exatamente os protocolos novos do gabarito, na ordem do extrato", () => {
    for (const { simulado, funil } of aceitos()) {
      expect(
        funil.novos.map((l) => l.protocolo),
        simulado.dia,
      ).toEqual(simulado.gabarito.novos);
    }
  });

  it("RN-01 item 4: avisa os mesmos protocolos com depósito em ano sem base", () => {
    for (const { simulado, funil } of aceitos()) {
      expect(funil.avisos.anoSemBase, simulado.dia).toEqual(simulado.gabarito.avisos.anoSemBase);
    }
  });

  it("RN-01: o período testado passa por todos os motivos de descarte", () => {
    const vistos = new Set(
      aceitos().flatMap(({ funil }) => RESULTADOS_DO_FUNIL.filter((r) => funil.contagem[r] > 0)),
    );
    expect([...DO_GABARITO].filter((r) => !vistos.has(r))).toEqual([]);
  });
});
