import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste } from "@orvalia/db/testing";
import { implantarCrp, type DiaSimulado } from "@orvalia/synth";
import { simulacaoDeReferencia } from "@orvalia/synth/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gravar, simular, type ResultadoDaExecucao } from "./execucao.ts";
import { VERSAO_REGRAS } from "./versao.ts";

const TIMEOUT_MS = 240_000;

let conexao: ConexaoPGlite;
let dia: DiaSimulado;
let parceiro: string;
let resultado: ResultadoDaExecucao;
let protocolosNaCrp: number;

const consultar = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await conexao.client.query<T>(sql, params)).rows;
const contar = async (sql: string, params: unknown[] = []) =>
  (await consultar<{ n: number }>(`select count(*)::int as n from ${sql}`, params))[0]?.n;

/** Extrato pequeno, com as colunas que o motor exige, para as travas e a limpeza. */
function extrato(dataExtrato: string, linhas = 3): string {
  const cabecalho = "PROTOCOLO;PARCEIRO;AREA;STATUS;VALOR;DATA_DEPOSITO;DATA_ENTRADA;DATA_EXTRATO";
  const corpo = Array.from({ length: linhas }, (_, i) =>
    [
      `RP-2026-9${String(i).padStart(6, "0")}`,
      parceiro,
      "TRIAGEM_FINANCEIRA",
      "ABERTO",
      "812,40",
      "03/01/2026",
      "05/01/2026",
      dataExtrato,
    ].join(";"),
  );
  return [cabecalho, ...corpo, ""].join("\r\n");
}
const br = (iso: string) => iso.split("-").reverse().join("/");

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
  // A implantação usa o ERP antes do primeiro dia: o mesmo estado que o gabarito toma como já conhecido.
  const ref = await simulacaoDeReferencia(1);
  await implantarCrp(conexao.db, ref.legado);
  parceiro = ref.mundo.carteira[0]!.nome;
  protocolosNaCrp = (await contar("crp.protocolos"))!;
  dia = ref.dias[0]!;
  resultado = await simular(conexao.db, { dia: dia.dia, arquivo: dia.arquivo, texto: dia.csv });
}, TIMEOUT_MS);

afterAll(() => conexao?.fechar());

describe("simular, no primeiro dia depois da implantação (semente 42)", () => {
  it("termina simulada, com o sha256, as versões e o tempo de cada etapa", async () => {
    expect(resultado.situacao).toBe("simulada");
    const [e] = await consultar<Record<string, unknown>>(
      "select * from audit.execucoes where id = $1",
      [resultado.execucaoId],
    );
    expect(e).toMatchObject({
      modo: "simulacao",
      situacao: "simulada",
      codigo_saida: 0,
      linhas_extrato: dia.gabarito.linhas,
      versao_regras: VERSAO_REGRAS,
    });
    expect(e?.["extrato_sha256"]).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.keys(e?.["tempos_ms"] as object)).toEqual(
      expect.arrayContaining(["raw", "staging", "funil", "gravacao", "limpeza"]),
    );
  });

  it("carrega o extrato inteiro em raw e em staging", async () => {
    expect(await contar("raw.extrato_linhas")).toBe(dia.gabarito.linhas);
    expect(await contar("staging.extrato")).toBe(dia.gabarito.linhas);
  });

  it("RN-08: grava em staging.problemas os defeitos de linha do dia", async () => {
    const defeitosNoContrato = dia.gabarito.defeitos.filter((d) => d.defeito !== "ano_futuro");
    expect(await contar("staging.problemas")).toBe(defeitosNoContrato.length);
  });

  it("RN-01: a contagem do funil gravada bate com o gabarito", async () => {
    const linhas = await consultar<{ resultado: string; linhas: number }>(
      "select resultado::text, linhas from audit.funil where execucao_id = $1",
      [resultado.execucaoId],
    );
    const gravado = Object.fromEntries(linhas.map((l) => [l.resultado, l.linhas]));
    const { protocolo_invalido, ...resto } = gravado;
    expect(protocolo_invalido).toBe(0);
    expect(resto).toEqual(dia.gabarito.funil);
  });

  it("RN-01: o resultado de cada linha aponta os protocolos novos do gabarito", async () => {
    const novos = await consultar<{ protocolo: string }>(
      `select protocolo from audit.funil_linhas where execucao_id = $1 and resultado = 'novo'
       order by linha`,
      [resultado.execucaoId],
    );
    expect(await contar("audit.funil_linhas")).toBe(dia.gabarito.linhas);
    expect(novos.map((n) => n.protocolo)).toEqual(dia.gabarito.novos);
  });

  it("RN-11: grava os avisos de parceiro parecido do gabarito, com o nome como veio", async () => {
    const avisos = await consultar<{ protocolo: string; parceiro: string; parecido_com: string }>(
      `select protocolo, detalhe->>'parceiro' as parceiro, detalhe->>'parecidoCom' as parecido_com
       from audit.avisos where execucao_id = $1 and tipo = 'parceiro_parecido' order by linha`,
      [resultado.execucaoId],
    );
    expect(dia.gabarito.avisos.parceiroParecido.length).toBeGreaterThan(0);
    expect(avisos.map(({ protocolo, parceiro }) => ({ protocolo, parceiro }))).toEqual(
      dia.gabarito.avisos.parceiroParecido,
    );
  });

  it("RN-11: o parceiro de fora que a implantação gravou como conhecido não gera aviso", async () => {
    const [conhecido] = await consultar<{ nome: string }>("select nome from crp.parceiros_fora");
    expect(conhecido).toBeDefined();
    expect(dia.csv).toContain(conhecido!.nome);
    const avisados = await consultar<{ parceiro: string }>(
      "select distinct detalhe->>'parceiro' as parceiro from audit.avisos where tipo = 'parceiro_parecido'",
    );
    expect(avisados.map((a) => a.parceiro)).not.toContain(conhecido!.nome);
  });

  it("RN-01 item 4: grava os avisos de ano sem base do gabarito", async () => {
    const avisos = await consultar<{ protocolo: string }>(
      `select protocolo from audit.avisos where execucao_id = $1 and tipo = 'ano_sem_base' order by linha`,
      [resultado.execucaoId],
    );
    expect(avisos.map((a) => a.protocolo)).toEqual(dia.gabarito.avisos.anoSemBase);
  });

  it("simulação não mexe na CRP", async () => {
    expect(await contar("crp.protocolos")).toBe(protocolosNaCrp);
  });
});

describe("estados dos protocolos da CRP no primeiro dia, contra os eventos do ERP simulado", () => {
  /** Protocolos da CRP com área ou status em branco no extrato do dia: a linha não diz para onde foram. */
  const emBranco = () =>
    new Set(
      dia.gabarito.defeitos
        .filter((d) => d.defeito === "area_em_branco" || d.defeito === "status_em_branco")
        .map((d) => d.protocolo),
    );
  const daCrp = async () =>
    new Set(
      (await consultar<{ protocolo: string }>("select protocolo from crp.protocolos")).map(
        (p) => p.protocolo,
      ),
    );
  const ordenar = (lista: Iterable<string>) => [...lista].sort();

  it("RN-05: conclui hoje exatamente os da CRP que o ERP concluiu hoje", async () => {
    const crp = await daCrp();
    const branco = emBranco();
    const esperados = dia.eventos.concluidos.filter((p) => crp.has(p) && !branco.has(p));
    const concluidos = resultado
      .estados!.mudancas.filter((m) => m.faseDepois === "CONCLUIDO" && m.faseAntes !== "CONCLUIDO")
      .map((m) => m.protocolo);
    expect(esperados.length).toBeGreaterThan(0);
    expect(ordenar(concluidos)).toEqual(ordenar(esperados));
    expect(resultado.contagens["estados_concluidos"]).toBe(esperados.length);
  });

  it("RN-06: os concluídos do acompanhamento vão para o arquivo com a data do dia", () => {
    const paraArquivo = resultado.estados!.mudancas.filter((m) => m.campos.includes("destino"));
    expect(paraArquivo.length).toBe(resultado.estados!.contagem.paraArquivo);
    for (const m of paraArquivo) {
      expect(m.depois).toMatchObject({ destino: "arquivo", dataConclusao: dia.dia });
    }
  });

  it("RN-05: aponta como reabertos os da CRP que o ERP reabriu hoje", async () => {
    const crp = await daCrp();
    const branco = emBranco();
    const esperados = dia.eventos.reabertos.filter((p) => crp.has(p) && !branco.has(p));
    // O ERP reabre o dia todo, mas no primeiro dia da semente 42 nenhum reaberto é da carteira: a conferência aqui é
    // que nada além deles vira aviso. A gravação de três dias (gravacao.test.ts) exige reabertos de verdade.
    expect(dia.eventos.reabertos.length).toBeGreaterThan(0);
    expect(ordenar(resultado.estados!.avisos.reaberto.map((a) => a.protocolo))).toEqual(
      ordenar(esperados),
    );
  });

  it("RN-08: a linha da CRP com área ou status em branco vira quebra de regra, e nada fica em branco", async () => {
    const crp = await daCrp();
    const esperadas = dia.gabarito.defeitos
      .filter(
        (d) =>
          (d.defeito === "area_em_branco" || d.defeito === "status_em_branco") &&
          crp.has(d.protocolo),
      )
      .map((d) => d.linha);
    const quebras = resultado.estados!.quebras;
    expect(quebras.every((q) => q.origem === "extrato")).toBe(true);
    expect(quebras.map((q) => q.linha).sort((a, b) => a! - b!)).toEqual(
      esperadas.sort((a, b) => a - b),
    );
  });

  it("RN-08: grava em audit.quebras_regra cada quebra, com a linha que veio em branco", async () => {
    const gravadas = await consultar<{
      protocolo: string;
      campo: string;
      origem: string;
      linha: number;
    }>(
      `select protocolo, campo::text, origem::text, linha from audit.quebras_regra
       where execucao_id = $1 order by linha, campo`,
      [resultado.execucaoId],
    );
    const esperadas = [...resultado.estados!.quebras].sort(
      (a, b) => a.linha! - b.linha! || a.campo.localeCompare(b.campo),
    );
    expect(gravadas).toEqual(esperadas);
  });

  it("RN-03 e RN-05: grava os avisos de repetido e de reaberto na linha do extrato", async () => {
    const gravados = await consultar<{ tipo: string; protocolo: string; linha: number }>(
      `select tipo::text, protocolo, linha from audit.avisos
       where execucao_id = $1 and tipo in ('repetido', 'reaberto') order by tipo, linha`,
      [resultado.execucaoId],
    );
    const { reaberto, repetido } = resultado.estados!.avisos;
    const esperados = [
      ...reaberto.map((a) => ({ tipo: "reaberto", protocolo: a.protocolo, linha: a.linha })),
      ...repetido.map((a) => ({ tipo: "repetido", protocolo: a.protocolo, linha: a.linha })),
    ].sort((a, b) => a.tipo.localeCompare(b.tipo) || a.linha - b.linha);
    expect(gravados).toEqual(esperados);
  });

  it("RN-03: o protocolo repetido no extrato vira aviso", async () => {
    const crp = await daCrp();
    const repetidos = new Set(
      dia.gabarito.defeitos
        .filter((d) => d.defeito === "repetido" && crp.has(d.protocolo))
        .map((d) => d.protocolo),
    );
    expect(ordenar(resultado.estados!.avisos.repetido.map((a) => a.protocolo))).toEqual(
      ordenar(repetidos),
    );
  });
});

describe("repetido e quebra de regra num protocolo da CRP", () => {
  // No primeiro dia da semente 42, os defeitos caem nos protocolos que nascem: este extrato põe os dois na CRP.
  it(
    "RN-03 e RN-08: a segunda ocorrência em branco não apaga, vira quebra e o repetido vira aviso",
    async () => {
      const [p] = await consultar<{ protocolo: string; area: string; status: string }>(
        `select protocolo, area::text, status::text from crp.protocolos
         where destino = 'acompanhamento' and area = 'TRIAGEM_FINANCEIRA' order by protocolo limit 1`,
      );
      const linha = (area: string) =>
        [
          p!.protocolo,
          parceiro,
          area,
          p!.status,
          "812,40",
          "03/01/2026",
          "05/01/2026",
          "06/01/2026",
        ].join(";");
      const texto = [
        "PROTOCOLO;PARCEIRO;AREA;STATUS;VALOR;DATA_DEPOSITO;DATA_ENTRADA;DATA_EXTRATO",
        linha("AUDITORIA"),
        linha(""),
        "",
      ].join("\r\n");
      const r = await simular(conexao.db, {
        dia: "2026-01-06",
        arquivo: "EXR_20260106.csv",
        texto,
        minimoDeLinhas: 1,
      });
      expect(r.situacao).toBe("simulada");
      expect(r.estados!.mudancas.find((m) => m.protocolo === p!.protocolo)?.depois.area).toBe(
        "AUDITORIA",
      );
      expect(
        await consultar(
          "select protocolo, campo::text, origem::text, linha from audit.quebras_regra where execucao_id = $1",
          [r.execucaoId],
        ),
      ).toEqual([{ protocolo: p!.protocolo, campo: "area", origem: "extrato", linha: 2 }]);
      expect(
        await consultar(
          `select protocolo, linha, detalhe from audit.avisos
           where execucao_id = $1 and tipo = 'repetido'`,
          [r.execucaoId],
        ),
      ).toEqual([{ protocolo: p!.protocolo, linha: 1, detalhe: { linhas: [1, 2] } }]);
    },
    TIMEOUT_MS,
  );
});

describe("RN-08: valor acima do que o banco guarda (#100)", () => {
  it(
    "RN-08: a linha com VALOR acima de numeric(14,2) vira problema só dela, e a execução segue",
    async () => {
      const [cabecalho, primeira, segunda, ...resto] = extrato(br("2026-01-06"), 2).split("\r\n");
      const enorme = primeira!.replace("812,40", "1.000.000.000.000,00");
      const r = await simular(conexao.db, {
        dia: "2026-01-06",
        arquivo: "EXR_20260106.csv",
        texto: [cabecalho, enorme, segunda, ...resto].join("\r\n"),
        minimoDeLinhas: 1,
      });
      expect(r.situacao, r.mensagem ?? "").toBe("simulada");
      expect(
        await consultar(
          `select p.linha, p.codigo::text from staging.problemas p
           join raw.extratos e on e.id = p.extrato_id where e.execucao_id = $1`,
          [r.execucaoId],
        ),
      ).toEqual([{ linha: 1, codigo: "valor_fora_da_faixa" }]);
      expect(r.funil!.contagem.valor_ilegivel).toBe(1);
    },
    TIMEOUT_MS,
  );
});

describe("RN-08: linha em branco e aspa solta no extrato (#114)", () => {
  it(
    "RN-08: o extrato segue, a linha em branco vira aviso nas contagens e a aspa fica no raw como veio",
    async () => {
      const [cabecalho, primeira, segunda, terceira] = extrato(br("2026-01-06")).split("\r\n");
      const comPolegada = primeira!.replace(parceiro, `${parceiro} 5" POL`);
      const r = await simular(conexao.db, {
        dia: "2026-01-06",
        arquivo: "EXR_20260106.csv",
        texto: [cabecalho, comPolegada, "", segunda, terceira, "", ""].join("\r\n"),
        minimoDeLinhas: 1,
      });
      expect(r.situacao, r.mensagem ?? "").toBe("simulada");
      const [execucao] = await consultar<{ contagens: Record<string, number> }>(
        "select contagens from audit.execucoes where id = $1",
        [r.execucaoId],
      );
      expect(execucao!.contagens).toMatchObject({ linhas: 3, linhas_em_branco: 2 });
      expect(
        await consultar(
          `select l.linha, l.campos[2] as parceiro from raw.extrato_linhas l
           join raw.extratos e on e.id = l.extrato_id where e.execucao_id = $1 order by l.linha`,
          [r.execucaoId],
        ),
      ).toEqual([
        { linha: 1, parceiro: `${parceiro} 5" POL` },
        { linha: 2, parceiro },
        { linha: 3, parceiro },
      ]);
    },
    TIMEOUT_MS,
  );
});

describe("travas da seção 4", () => {
  it(
    "recusa o extrato de outro dia, mas guarda o raw para conferência",
    async () => {
      const r = await simular(conexao.db, {
        dia: "2026-01-06",
        arquivo: "EXR_20260106.csv",
        texto: extrato("05/01/2026"),
        minimoDeLinhas: 1,
      });
      expect(r).toMatchObject({ situacao: "recusada", funil: null });
      expect(r.mensagem).toMatch(/do dia 2026-01-05, não de 2026-01-06/);
      expect(
        await contar(
          "raw.extratos x join staging.extrato s on s.extrato_id = x.id where x.execucao_id = $1",
          [r.execucaoId],
        ),
      ).toBe(0);
      expect(await contar("raw.extratos where execucao_id = $1", [r.execucaoId])).toBe(1);
      expect(await contar("audit.funil where execucao_id = $1", [r.execucaoId])).toBe(0);
    },
    TIMEOUT_MS,
  );

  it(
    "recusa o extrato filtrado, com menos linhas que o mínimo",
    async () => {
      const r = await simular(conexao.db, {
        dia: "2026-01-06",
        arquivo: "EXR_20260106.csv",
        texto: extrato("06/01/2026"),
      });
      expect(r.situacao).toBe("recusada");
      expect(r.mensagem).toMatch(/3 linhas, abaixo do mínimo de 20000/);
      const [e] = await consultar("select codigo_saida from audit.execucoes where id = $1", [
        r.execucaoId,
      ]);
      expect(e).toEqual({ codigo_saida: 2 });
    },
    TIMEOUT_MS,
  );

  it(
    "recusa o arquivo que nem é CSV, sem raw",
    async () => {
      const r = await simular(conexao.db, {
        dia: "2026-01-06",
        arquivo: "EXR_20260106.csv",
        texto: 'PROTOCOLO;"sem fechar\r\n',
      });
      expect(r.situacao).toBe("recusada");
      expect(await contar("raw.extratos where execucao_id = $1", [r.execucaoId])).toBe(0);
    },
    TIMEOUT_MS,
  );

  it(
    "recusa quando a CRP ainda não foi implantada",
    async () => {
      const vazio = await criarBancoDeTeste();
      try {
        const r = await simular(vazio.db, {
          dia: "2026-01-06",
          arquivo: "EXR_20260106.csv",
          texto: extrato("06/01/2026"),
          minimoDeLinhas: 1,
        });
        expect(r.situacao).toBe("recusada");
        expect(r.mensagem).toMatch(/npm run implantar/);
      } finally {
        await vazio.fechar();
      }
    },
    TIMEOUT_MS,
  );
});

describe("janela de 7 dias", () => {
  it(
    "guarda raw, staging e funil_linhas só dos últimos 7 dias; execuções e funil ficam",
    async () => {
      const dias = [
        "2026-01-06",
        "2026-01-07",
        "2026-01-08",
        "2026-01-09",
        "2026-01-12",
        "2026-01-13",
        "2026-01-14",
      ];
      for (const d of dias) {
        const r = await simular(conexao.db, {
          dia: d,
          arquivo: `EXR_${d.replaceAll("-", "")}.csv`,
          texto: extrato(br(d)),
          minimoDeLinhas: 1,
        });
        expect(r.situacao, d).toBe("simulada");
      }
      const diasNoRaw = await consultar<{ dia: string }>(
        "select distinct dia_negocio::text as dia from raw.extratos order by 1",
      );
      expect(diasNoRaw.map((d) => d.dia)).toEqual(dias);
      expect(
        await contar(
          "staging.extrato s join raw.extratos x on x.id = s.extrato_id where x.dia_negocio = '2026-01-05'",
        ),
      ).toBe(0);
      expect(
        await contar(
          "audit.funil_linhas f join audit.execucoes e on e.id = f.execucao_id where e.dia_negocio = '2026-01-05'",
        ),
      ).toBe(0);
      expect(await contar("audit.funil where execucao_id = $1", [resultado.execucaoId])).toBe(11);
      expect(await contar("audit.execucoes where dia_negocio = '2026-01-05'")).toBe(1);
    },
    TIMEOUT_MS,
  );
});

describe("limite de taxa do demo (ADR-0004, item 1)", () => {
  it(
    "a execução apaga as janelas do limite com mais de um dia e guarda as recentes",
    async () => {
      const chave = (c: string) => c.repeat(64);
      await conexao.client.query(
        `insert into demo.limites (acao, chave, janela_inicio, contagem) values
           ('simulacao', $1, now() - interval '2 days', 3),
           ('edicao', $2, now() - interval '5 minutes', 1)`,
        [chave("a"), chave("b")],
      );
      const d = "2026-01-15";
      const r = await simular(conexao.db, {
        dia: d,
        arquivo: `EXR_${d.replaceAll("-", "")}.csv`,
        texto: extrato(br(d)),
        minimoDeLinhas: 1,
      });
      expect(r.situacao).toBe("simulada");
      expect(await consultar("select acao::text, chave from demo.limites")).toEqual([
        { acao: "edicao", chave: chave("b") },
      ]);
    },
    TIMEOUT_MS,
  );
});

describe("erro de banco na carga (#101)", () => {
  it(
    "grava a causa do Postgres em poucas linhas, sem os parâmetros da carga em massa",
    async () => {
      // Sem INSERT em staging.extrato, a carga em massa falha no meio da execução, com o lote inteiro como parâmetro.
      await conexao.client.query('revoke insert on "staging"."extrato" from "orv_engine"');
      try {
        await expect(
          simular(conexao.db, {
            dia: "2026-01-06",
            arquivo: "EXR_20260106.csv",
            texto: extrato(br("2026-01-06"), 50),
            minimoDeLinhas: 1,
          }),
        ).rejects.toThrow();
      } finally {
        await conexao.client.query('grant insert on "staging"."extrato" to "orv_engine"');
      }
      const [e] = await consultar<{ situacao: string; codigo_saida: number; mensagem: string }>(
        `select situacao::text, codigo_saida, mensagem from audit.execucoes
         order by iniciada_em desc limit 1`,
      );
      expect(e).toMatchObject({ situacao: "erro", codigo_saida: 1 });
      expect(e!.mensagem).toMatch(/permission denied .*\(SQLSTATE 42501\)/);
      expect(e!.mensagem).not.toMatch(/params:|RP-2026-9/);
      expect(e!.mensagem.length).toBeLessThan(500);
    },
    TIMEOUT_MS,
  );
});

describe("janela por execução: o detalhe de cada dia não cresce com as simulações (#99)", () => {
  const DIA = "2026-01-16";
  const entrada = () => ({
    dia: DIA,
    arquivo: "EXR_20260116.csv",
    texto: extrato(br(DIA)),
    minimoDeLinhas: 1,
  });
  /** Execuções do dia que ainda têm detalhe em raw, staging e audit.funil_linhas, e quantas linhas cada tabela guarda. */
  const detalheDoDia = async () => ({
    extratos: (
      await consultar<{ execucao_id: string }>(
        "select execucao_id from raw.extratos where dia_negocio = $1 order by execucao_id",
        [DIA],
      )
    ).map((x) => x.execucao_id),
    linhasRaw: await contar(
      "raw.extrato_linhas l join raw.extratos x on x.id = l.extrato_id where x.dia_negocio = $1",
      [DIA],
    ),
    linhasStaging: await contar(
      "staging.extrato s join raw.extratos x on x.id = s.extrato_id where x.dia_negocio = $1",
      [DIA],
    ),
    funilLinhas: await contar(
      "audit.funil_linhas f join audit.execucoes e on e.id = f.execucao_id where e.dia_negocio = $1",
      [DIA],
    ),
  });

  it(
    "três simulações do mesmo dia deixam o detalhe só da última; execuções e funil das três ficam",
    async () => {
      const simuladas: string[] = [];
      for (let i = 0; i < 3; i++) {
        const r = await simular(conexao.db, entrada());
        expect(r.situacao, r.mensagem ?? "").toBe("simulada");
        simuladas.push(r.execucaoId);
      }
      expect(await detalheDoDia()).toEqual({
        extratos: [simuladas[2]],
        linhasRaw: 3,
        linhasStaging: 3,
        funilLinhas: 3,
      });
      for (const id of simuladas) {
        expect(await contar("audit.funil where execucao_id = $1", [id])).toBeGreaterThan(0);
      }
      expect(await contar("audit.execucoes where dia_negocio = $1", [DIA])).toBe(3);
    },
    TIMEOUT_MS,
  );

  it(
    "a gravação do dia guarda o detalhe dela; as simulações seguintes trocam só o da simulação",
    async () => {
      const gravada = await gravar(conexao.db, entrada());
      expect(gravada.situacao, gravada.mensagem ?? "").toBe("gravada");
      expect((await detalheDoDia()).extratos).toEqual([gravada.execucaoId]);
      let ultima = "";
      for (let i = 0; i < 2; i++) {
        const r = await simular(conexao.db, entrada());
        expect(r.situacao, r.mensagem ?? "").toBe("simulada");
        ultima = r.execucaoId;
      }
      expect(await detalheDoDia()).toEqual({
        extratos: [gravada.execucaoId, ultima].sort(),
        linhasRaw: 6,
        linhasStaging: 6,
        funilLinhas: 6,
      });
    },
    TIMEOUT_MS,
  );
});

describe("RN-13: parceiro que saiu da carteira", () => {
  const DIA = "2026-01-19";

  afterAll(async () => {
    await conexao.client.query("update crp.parceiros_carteira set ativo = true where nome = $1", [
      parceiro,
    ]);
  });

  it(
    "não gera protocolo novo, e os protocolos dele que já estão na CRP seguem sendo atualizados",
    async () => {
      // Os 3 primeiros nasceram na gravação de 16/01; o quarto é novo, e o primeiro foi recusado no ERP.
      const linhas = extrato(br(DIA), 4).split("\r\n");
      linhas[1] = linhas[1]!.replace(";ABERTO;", ";RECUSADO;");
      expect(await contar("crp.protocolos where protocolo = 'RP-2026-9000000'")).toBe(1);
      await conexao.client.query(
        "update crp.parceiros_carteira set ativo = false where nome = $1",
        [parceiro],
      );

      const r = await gravar(conexao.db, {
        dia: DIA,
        arquivo: "EXR_20260119.csv",
        texto: linhas.join("\r\n"),
        minimoDeLinhas: 1,
      });

      expect(r.situacao, r.mensagem ?? "").toBe("gravada");
      const funil = await consultar<{ protocolo: string; resultado: string }>(
        "select protocolo, resultado::text from audit.funil_linhas where execucao_id = $1 order by linha",
        [r.execucaoId],
      );
      expect(funil.map((f) => f.resultado)).toEqual(Array(4).fill("parceiro_fora_da_carteira"));
      expect(await contar("crp.protocolos where protocolo = 'RP-2026-9000003'")).toBe(0);
      const [recusado] = await consultar<{ status: string }>(
        "select status::text from crp.protocolos where protocolo = 'RP-2026-9000000'",
      );
      expect(recusado?.status).toBe("RECUSADO");
    },
    TIMEOUT_MS,
  );
});
