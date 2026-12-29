import { schema } from "@orvalia/db";
import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste } from "@orvalia/db/testing";
import {
  criarSimulacao,
  editarCrp,
  gerarMundo,
  implantarCrp,
  type DiaSimulado,
  type GabaritoDasEquipes,
  type Simulacao,
} from "@orvalia/synth";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { METRICAS_DE_VOLUME } from "./anomalias.ts";
import { hashDoBanco } from "./hash-do-banco.ts";
import { proximosDiasUteis, TOTAL } from "./previsao.ts";
import {
  atualizarPainel,
  CODIGOS_DE_SAIDA,
  devolverEspacoDaJanela,
  TABELAS_DA_JANELA,
  gravar,
  simular,
  type ResultadoDaExecucao,
} from "./execucao.ts";

const TIMEOUT_MS = 600_000;
const DIAS = 3;

let conexao: ConexaoPGlite;
let sim: Simulacao;
let carga: number;
const dias: DiaSimulado[] = [];
const execucoes: ResultadoDaExecucao[] = [];
/** O que as equipes deixaram depois de cada gravação, menos a última: o gabarito da RN-07 da gravação seguinte. */
const equipes: GabaritoDasEquipes[] = [];

const consultar = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await conexao.client.query<T>(sql, params)).rows;
const contar = async (sql: string, params: unknown[] = []) =>
  (await consultar<{ n: number }>(`select count(*)::int as n from ${sql}`, params))[0]?.n;

let hashDepoisDaGravacao: string;
const contagens = async () => ({
  protocolos: await contar("crp.protocolos"),
  periodos: await contar("crp.protocolos_historico"),
  alteracoes: await contar("audit.alteracoes"),
});

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
  const mundo = gerarMundo(42);
  sim = criarSimulacao(mundo, "2026-01-05");
  const legado = sim.cargaInicial.map((p) => sim.erp.repasses.get(p)!);
  carga = legado.length;
  await implantarCrp(conexao.db, { mundo, dia: "2026-01-02", carga: legado });
  for (let i = 0; i < DIAS; i++) {
    const dia = sim.avancar();
    dias.push(dia);
    execucoes.push(
      await gravar(conexao.db, { dia: dia.dia, arquivo: dia.arquivo, texto: dia.csv }),
    );
    if (i < DIAS - 1) equipes.push(await editarCrp(conexao.db, dia.dia, 42));
  }
  hashDepoisDaGravacao = await hashDoBanco(conexao.db);
}, TIMEOUT_MS);

afterAll(() => conexao?.fechar());

describe(`gravar ${DIAS} dias seguidos (semente 42)`, () => {
  it("o banco depois dos dias gravados não muda sem querer (equivalência das otimizações, #61)", () => {
    // Mudou o resultado de propósito (regra, gerador ou esquema)? Confira e atualize este hash no mesmo commit.
    expect(hashDepoisDaGravacao).toBe(
      "9c707aea87c9a57e8ae2b9f9ba2db8474803009a99d4a888e901ed76a895e4a2",
    );
  });

  it("grava os dias sem defeito do extrato e fica com a situação certa em audit.execucoes", async () => {
    expect(dias.map((d) => d.gabarito.trava)).toEqual(dias.map(() => null));
    expect(execucoes.map((e) => [e.modo, e.situacao])).toEqual(
      dias.map(() => ["gravacao", "gravada"]),
    );
    expect(
      await contar(
        "audit.execucoes where modo = 'gravacao' and situacao = 'gravada' and codigo_saida = 0",
      ),
    ).toBe(DIAS);
  });

  it("RN-01: os protocolos novos do gabarito nascem na CRP, com o cadastro do parceiro", async () => {
    const novos = dias.flatMap((d) => d.gabarito.novos);
    expect(await contar("crp.protocolos")).toBe(carga + novos.length);
    const primeiro = dias[0]!.gabarito.novos;
    const nascidos = await consultar<{
      protocolo: string;
      base: string;
      base_do_deposito: string;
      data_conclusao: string | null;
      estagio_hub: string | null;
      versao: number;
      cadastro_ok: boolean;
    }>(
      `select p.protocolo, p.base::text, p.data_conclusao::text, p.estagio_hub, p.versao,
         case when p.data_deposito >= '2026-01-01' then '2026' else '2024_2025' end as base_do_deposito,
         p.regiao = c.regiao and p.analista_hub = h.nome and p.analista_central = e.nome as cadastro_ok
       from crp.protocolos p
       join crp.parceiros_carteira c on c.id = p.parceiro_id
       join crp.equipe h on h.id = c.analista_hub_id
       join crp.equipe e on e.id = c.analista_central_id
       where p.protocolo = any($1)`,
      [primeiro],
    );
    expect(nascidos).toHaveLength(primeiro.length);
    // RN-02: a base sai do ano do depósito, que pode ser do ano anterior à entrada no ERP. O estágio nasce vazio;
    // quem mudou depois de nascer (concluiu e foi para o arquivo, por exemplo) já tem o estágio do destino.
    for (const n of nascidos) {
      expect(n).toMatchObject({ base: n.base_do_deposito, cadastro_ok: true });
      if (n.versao === 1) expect(n.estagio_hub, n.protocolo).toBeNull();
    }
    expect(nascidos.filter((n) => n.versao === 1).length).toBeGreaterThan(nascidos.length / 2);
  });

  it("RN-05: nos dias gravados, o reaberto da CRP vira aviso, e só o que o ERP reabriu no dia", () => {
    const avisos = execucoes.map((e) => e.estados!.avisos.reaberto.map((a) => a.protocolo));
    // O primeiro dia da semente 42 não tem reaberto da carteira; os seguintes têm (o execucao.test.ts confere o dia 1).
    expect(avisos.flat().length).toBeGreaterThan(0);
    avisos.forEach((lista, i) => {
      const reabertos = new Set(dias[i]!.eventos.reabertos);
      for (const protocolo of lista) expect(reabertos.has(protocolo)).toBe(true);
    });
  });

  it("RN-01: o novo de ontem não volta como novo hoje", () => {
    for (const e of execucoes.slice(1)) {
      expect(e.funil!.contagem.novo).toBe(dias[execucoes.indexOf(e)]!.gabarito.novos.length);
    }
  });

  it("RN-07: a gravação seguinte às edições das equipes manda para devoluções o que o gabarito diz", async () => {
    const devolvidos = equipes.reduce((s, g) => s + g.paraDevolucao.length, 0);
    expect(devolvidos).toBeGreaterThan(0);
    equipes.forEach((gabarito, i) => {
      const estados = execucoes[i + 1]!.estados!;
      const foram = estados.mudancas
        .filter((m) => m.depois.destino === "devolucao" && m.antes.destino === "acompanhamento")
        .map((m) => m.protocolo)
        .sort();
      expect(foram).toEqual([...gabarito.paraDevolucao].sort());
      expect(estados.contagem.paraDevolucao).toBe(gabarito.paraDevolucao.length);
      expect(estados.contagem.devolucaoParcial).toBe(gabarito.devolucaoParcial.length);
    });
    expect(await contar("crp.protocolos where destino = 'devolucao'")).toBe(devolvidos);
  });

  it("RN-07: o devolvido não vai para o arquivo, e o DEVOLVIDO num estágio só fica onde estava", async () => {
    const parciais = equipes.at(-1)!.devolucaoParcial;
    expect(parciais.length).toBeGreaterThan(0);
    const destinos = await consultar<{ destino: string }>(
      "select destino::text from crp.protocolos where protocolo = any($1)",
      [parciais],
    );
    expect(destinos.every((d) => d.destino !== "devolucao")).toBe(true);
    expect(
      await contar(
        "crp.protocolos where destino = 'arquivo' and estagio_hub = 'DEVOLVIDO' and estagio_central = 'DEVOLVIDO'",
      ),
    ).toBe(0);
  });

  it("RN-03: no fim, área e status da CRP são os do ERP (menos as linhas do dia em branco)", async () => {
    const ultimo = dias.at(-1)!;
    const emBranco = new Set(
      ultimo.gabarito.defeitos
        .filter((d) => d.defeito === "area_em_branco" || d.defeito === "status_em_branco")
        .map((d) => d.protocolo),
    );
    const crp = await consultar<{ protocolo: string; area: string; status: string }>(
      "select protocolo, area::text, status::text from crp.protocolos",
    );
    let conferidos = 0;
    for (const p of crp) {
      const erp = sim.erp.repasses.get(p.protocolo);
      if (!erp || emBranco.has(p.protocolo)) continue;
      expect({ protocolo: p.protocolo, area: p.area, status: p.status }).toEqual({
        protocolo: p.protocolo,
        area: erp.area,
        status: erp.status,
      });
      conferidos++;
    }
    expect(conferidos).toBeGreaterThan(carga * 0.9);
  });

  it("RN-05/RN-06: nenhum concluído fica no acompanhamento, e o arquivado do dia tem a data do dia", async () => {
    expect(
      await contar("crp.protocolos where destino = 'acompanhamento' and fase = 'CONCLUIDO'"),
    ).toBe(0);
    const arquivados = await consultar<{ conclusao: string; dia: string }>(
      `select p.data_conclusao::text as conclusao, e.dia_negocio::text as dia
       from audit.alteracoes a
       join audit.execucoes e on e.id = a.execucao_id
       join crp.protocolos p on p.protocolo = a.protocolo
       where a.campo = 'destino' and a.depois = 'arquivo'`,
    );
    expect(arquivados.length).toBe(
      execucoes.reduce((s, e) => s + e.estados!.contagem.paraArquivo, 0),
    );
    expect(arquivados.length).toBeGreaterThan(0);
    for (const a of arquivados) expect(a.conclusao).toBe(a.dia);
  });

  it("SCD2: cada protocolo tem um período aberto igual ao estado, e os períodos não se sobrepõem", async () => {
    expect(
      await contar(`crp.protocolos p
        left join crp.protocolos_historico h on h.protocolo = p.protocolo and h.valido_ate is null
        where h.id is null or h.area is distinct from p.area or h.status is distinct from p.status
          or h.fase <> p.fase or h.destino <> p.destino`),
    ).toBe(0);
    expect(
      await contar(`(
        select valido_ate, lead(valido_de) over (partition by protocolo order by valido_de) as proximo
        from crp.protocolos_historico) t
        where t.valido_ate is not null and t.proximo is distinct from t.valido_ate`),
    ).toBe(0);
    const comPeriodo = execucoes.reduce(
      (s, e) =>
        s +
        e.estados!.mudancas.filter((m) =>
          m.campos.some((c) => c === "area" || c === "status" || c === "destino"),
        ).length,
      0,
    );
    expect(await contar("crp.protocolos_historico where valido_ate is not null")).toBe(comPeriodo);
  });

  it("audit.alteracoes: um registro por campo alterado, com antes e depois, feito pelo motor", async () => {
    const esperado = execucoes.reduce(
      (s, e) => s + e.estados!.mudancas.reduce((t, m) => t + m.campos.length, 0),
      0,
    );
    expect(await contar("audit.alteracoes where origem = 'motor'")).toBe(esperado);
    const m = execucoes[0]!.estados!.mudancas.find((x) => x.campos.includes("destino"))!;
    const destino = await consultar(
      "select antes, depois from audit.alteracoes where protocolo = $1 and campo = 'destino'",
      [m.protocolo],
    );
    expect(destino).toEqual([{ antes: "acompanhamento", depois: m.depois.destino }]);
  });

  it(
    "idempotência: gravar de novo o mesmo dia é recusado e não muda nada",
    async () => {
      const antes = await contagens();
      const ultimo = dias.at(-1)!;
      const r = await gravar(conexao.db, {
        dia: ultimo.dia,
        arquivo: ultimo.arquivo,
        texto: ultimo.csv,
      });
      expect(r.situacao).toBe("recusada");
      expect(r.mensagem).toMatch(/já foi gravado/);
      expect(await contagens()).toEqual(antes);
    },
    TIMEOUT_MS,
  );

  it(
    "seção 4: não grava um dia anterior ao último gravado",
    async () => {
      const r = await gravar(conexao.db, { dia: "2026-01-04", arquivo: "x.csv", texto: "" });
      expect(r.situacao).toBe("recusada");
      expect(r.mensagem).toMatch(/2026-01-07 já foi gravado: gravar 2026-01-04 depois dele/);
    },
    TIMEOUT_MS,
  );

  it(
    "simulação depois da gravação não muda a CRP",
    async () => {
      const antes = await contagens();
      const ultimo = dias.at(-1)!;
      const r = await simular(conexao.db, {
        dia: ultimo.dia,
        arquivo: ultimo.arquivo,
        texto: ultimo.csv,
      });
      expect(r.situacao).toBe("simulada");
      expect(r.estados!.mudancas).toEqual([]);
      expect(r.funil!.contagem.novo).toBe(0);
      expect(await contagens()).toEqual(antes);
    },
    TIMEOUT_MS,
  );
});

const diasEntre = (de: string, ate: string) => (Date.parse(ate) - Date.parse(de)) / 86_400_000;

/** Percentil contínuo, como o `percentile_cont` do Postgres. */
function percentil(valores: number[], p: number): number {
  const v = [...valores].sort((a, b) => a - b);
  const pos = (v.length - 1) * p;
  const base = Math.floor(pos);
  return v[base]! + (v[Math.min(base + 1, v.length - 1)]! - v[base]!) * (pos - base);
}
const umaCasa = (n: number) => Math.round(n * 10) / 10;

describe("RN-10: painel atualizado depois de cada gravação", () => {
  it("cada gravação mede o refresh do painel, fora da transação do dia", () => {
    for (const e of execucoes) expect(e.temposMs["painel"]).toBeGreaterThanOrEqual(0);
  });

  it("a consolidada traz todos os protocolos, com a idade até o último dia gravado", async () => {
    const ultimo = dias.at(-1)!.dia;
    expect(await consultar("select dia::text from analytics.dia_referencia")).toEqual([
      { dia: ultimo },
    ]);
    expect(await contar("analytics.consolidada")).toBe(await contar("crp.protocolos"));
    const errados = await consultar(
      `
      select c.protocolo from analytics.consolidada c join crp.protocolos p using (protocolo)
      where c.destino <> p.destino or c.fase <> p.fase
        or c.idade_dias <> coalesce(p.data_conclusao, $1::date) - p.data_inicio`,
      [ultimo],
    );
    expect(errados).toEqual([]);
  });

  it("mv_aging: contagem, percentis e faixas do acompanhamento por região e fase", async () => {
    const ultimo = dias.at(-1)!.dia;
    const abertos = await consultar<{ regiao: string; fase: string; inicio: string }>(`
      select regiao, fase::text, data_inicio::text as inicio from crp.protocolos
      where destino = 'acompanhamento'`);
    const esperado = [...Map.groupBy(abertos, (p) => `${p.regiao}|${p.fase}`)]
      .map(([chave, ps]) => {
        const idades = ps.map((p) => diasEntre(p.inicio, ultimo));
        const [regiao, fase] = chave.split("|");
        return {
          regiao,
          fase,
          protocolos: ps.length,
          p50: umaCasa(percentil(idades, 0.5)),
          p90: umaCasa(percentil(idades, 0.9)),
          faixas: [
            idades.filter((i) => i <= 30).length,
            idades.filter((i) => i > 30 && i <= 60).length,
            idades.filter((i) => i > 60 && i <= 90).length,
            idades.filter((i) => i > 90).length,
          ],
        };
      })
      .sort((a, b) => `${a.regiao}|${a.fase}`.localeCompare(`${b.regiao}|${b.fase}`));
    const mv = await consultar<{
      regiao: string;
      fase: string;
      protocolos: number;
      p50: string;
      p90: string;
      faixas: number[];
    }>(`
      select regiao, fase::text, protocolos, idade_p50::text as p50, idade_p90::text as p90,
        array[ate_30, de_31_a_60, de_61_a_90, acima_de_90] as faixas
      from analytics.mv_aging order by regiao || '|' || fase::text collate "C"`);
    expect(esperado.length).toBeGreaterThan(0);
    expect(mv.map((l) => ({ ...l, p50: Number(l.p50), p90: Number(l.p90) }))).toEqual(esperado);
  });

  it("mv_throughput_semanal: entradas e conclusões da semana gravada, em todas as regiões", async () => {
    const semana = "2026-01-05";
    const fim = "2026-01-12";
    const mv = await consultar<{
      semana: string;
      entradas: number;
      conclusoes: number;
      saldo: number;
    }>(`
      select semana::text, sum(entradas)::int as entradas, sum(conclusoes)::int as conclusoes,
        sum(saldo)::int as saldo
      from analytics.mv_throughput_semanal group by semana`);
    const entradas = await contar("crp.protocolos where data_inicio >= $1 and data_inicio < $2", [
      semana,
      fim,
    ]);
    const conclusoes = await contar(
      "crp.protocolos where data_conclusao >= $1 and data_conclusao < $2",
      [semana, fim],
    );
    expect(conclusoes).toBeGreaterThan(0);
    expect(mv).toEqual([{ semana, entradas, conclusoes, saldo: entradas! - conclusoes! }]);
    expect(await contar("analytics.mv_throughput_semanal")).toBe(await contar("crp.regioes"));
  });

  it("mv_lead_time_fase: passagens terminadas por fase, juntando períodos seguidos na mesma fase", async () => {
    const periodos = await consultar<{
      protocolo: string;
      fase: string;
      de: string;
      ate: string | null;
      execucao: string | null;
    }>(`
      select protocolo, fase::text, valido_de::text as de, valido_ate::text as ate, execucao_id as execucao
      from crp.protocolos_historico order by protocolo, valido_de, id`);
    const duracoes = new Map<string, number[]>();
    for (const ps of Map.groupBy(periodos, (p) => p.protocolo).values()) {
      let i = 0;
      while (i < ps.length) {
        let j = i;
        while (j + 1 < ps.length && ps[j + 1]!.fase === ps[i]!.fase) j++;
        const ate = ps[j]!.ate;
        if (ate !== null && ps[i]!.execucao !== null && ps[i]!.fase !== "CONCLUIDO") {
          const lista = duracoes.get(ps[i]!.fase) ?? [];
          lista.push(diasEntre(ps[i]!.de, ate));
          duracoes.set(ps[i]!.fase, lista);
        }
        i = j + 1;
      }
    }
    const esperado = [...duracoes]
      .map(([fase, d]) => ({ fase, passagens: d.length, p50: umaCasa(percentil(d, 0.5)) }))
      .sort((a, b) => a.fase.localeCompare(b.fase));
    const mv = await consultar<{ fase: string; passagens: number; p50: string }>(`
      select fase::text, passagens, dias_p50::text as p50 from analytics.mv_lead_time_fase
      order by fase::text collate "C"`);
    expect(esperado.length).toBeGreaterThan(0);
    expect(mv.map((l) => ({ ...l, p50: Number(l.p50) }))).toEqual(esperado);
  });

  it(
    "uma falha no painel não desfaz a gravação: o dia fica gravado com pendência e o refresh seguinte resolve",
    async () => {
      const antes = await contar("crp.protocolos");
      const dia = sim.avancar();
      expect(dia.gabarito.trava).toBeNull();
      await conexao.client.query("revoke maintain on analytics.mv_lead_time_fase from orv_engine");
      let r: ResultadoDaExecucao;
      try {
        r = await gravar(conexao.db, { dia: dia.dia, arquivo: dia.arquivo, texto: dia.csv });
      } finally {
        await conexao.client.query("grant maintain on analytics.mv_lead_time_fase to orv_engine");
      }
      expect(r.situacao).toBe("gravada_com_pendencia_painel");
      expect(r.mensagem).toMatch(/O dia está gravado, mas o painel não foi atualizado/);
      expect(await contar("crp.protocolos")).toBe(antes! + dia.gabarito.novos.length);
      expect(
        await consultar("select situacao::text, codigo_saida from audit.execucoes where id = $1", [
          r.execucaoId,
        ]),
      ).toEqual([
        {
          situacao: "gravada_com_pendencia_painel",
          codigo_saida: CODIGOS_DE_SAIDA.gravada_com_pendencia_painel,
        },
      ]);
      // A transação do refresh voltou inteira: o mv_aging, atualizado antes da falha, ainda é o do dia anterior.
      const somaAging = async () =>
        (
          await consultar<{ n: number }>("select sum(protocolos)::int as n from analytics.mv_aging")
        )[0]!.n;
      const abertos = await contar("crp.protocolos where destino = 'acompanhamento'");
      expect(await somaAging()).not.toBe(abertos);

      // #104: refazer o refresh fecha a pendência e deixa o rastro da falha.
      const registro = async () =>
        (
          await consultar<{
            situacao: string;
            codigo_saida: number;
            mensagem: string;
            em_dia: boolean;
          }>(
            `select situacao::text, codigo_saida, mensagem, painel_atualizado_em is not null as em_dia
             from audit.execucoes where id = $1`,
            [r.execucaoId],
          )
        )[0]!;
      expect((await registro()).em_dia).toBe(false);
      expect(await atualizarPainel(conexao.db)).toEqual([
        { execucaoId: r.execucaoId, dia: dia.dia, pendente: true },
      ]);
      expect(await somaAging()).toBe(abertos);
      const resolvida = await registro();
      expect(resolvida).toMatchObject({ situacao: "gravada", codigo_saida: 3, em_dia: true });
      expect(resolvida.mensagem).toContain(r.mensagem!);
      expect(resolvida.mensagem).toMatch(/Pendência resolvida/);
      // Sem nada em aberto, refaz o refresh e não mexe em execução nenhuma.
      expect(await atualizarPainel(conexao.db)).toEqual([]);
      expect(await registro()).toEqual(resolvida);

      const deNovo = await gravar(conexao.db, {
        dia: dia.dia,
        arquivo: dia.arquivo,
        texto: dia.csv,
      });
      expect(deNovo.situacao).toBe("recusada");
      expect(deNovo.mensagem).toMatch(/já foi gravado/);
    },
    TIMEOUT_MS,
  );
});

describe("RN-10: gravação sem o refresh do painel (#104)", () => {
  it("cada gravação concluída fica marcada com a hora do refresh", async () => {
    expect(
      await contar(
        "audit.execucoes where modo = 'gravacao' and situacao = 'gravada' and painel_atualizado_em is null",
      ),
    ).toBe(0);
  });

  it("se o processo morre entre o COMMIT e o refresh, a gravação aparece em aberto e o comando a fecha", async () => {
    // O estado que a queda deixa: a transação da gravação confirmou `gravada` e nada rodou depois dela.
    const { execucaoId } = execucoes.at(-1)!;
    await conexao.client.query(
      "update audit.execucoes set painel_atualizado_em = null where id = $1",
      [execucaoId],
    );
    expect(await atualizarPainel(conexao.db)).toEqual([
      { execucaoId, dia: dias.at(-1)!.dia, pendente: false },
    ]);
    expect(
      await consultar(
        `select situacao::text, mensagem, painel_atualizado_em is not null as em_dia
         from audit.execucoes where id = $1`,
        [execucaoId],
      ),
    ).toEqual([{ situacao: "gravada", mensagem: null, em_dia: true }]);
  });

  it("o refresh que falha não marca nada: a gravação continua em aberto", async () => {
    const { execucaoId } = execucoes.at(-1)!;
    await conexao.client.query(
      "update audit.execucoes set painel_atualizado_em = null where id = $1",
      [execucaoId],
    );
    await conexao.client.query("revoke maintain on analytics.mv_previsao_backlog from orv_engine");
    try {
      await expect(atualizarPainel(conexao.db)).rejects.toThrow();
    } finally {
      await conexao.client.query("grant maintain on analytics.mv_previsao_backlog to orv_engine");
    }
    expect(
      await contar("audit.execucoes where id = $1 and painel_atualizado_em is null", [execucaoId]),
    ).toBe(1);
    await atualizarPainel(conexao.db);
  });
});

describe("#96: o espaço da limpeza da janela volta para reúso", () => {
  const ultimoVacuum = async () =>
    Object.fromEntries(
      (
        await consultar<{ tabela: string; em: string | null }>(
          `select schemaname || '.' || relname as tabela, last_vacuum::text as em
           from pg_stat_user_tables where schemaname || '.' || relname = any($1)`,
          [[...TABELAS_DA_JANELA]],
        )
      ).map((l) => [l.tabela, l.em]),
    );

  it("cada gravação roda VACUUM nas tabelas da janela depois do COMMIT, e mede o tempo", async () => {
    const vacuum = await ultimoVacuum();
    expect(Object.keys(vacuum).sort()).toEqual([...TABELAS_DA_JANELA].sort());
    for (const tabela of TABELAS_DA_JANELA) expect(vacuum[tabela], tabela).not.toBeNull();
    for (const e of execucoes) {
      expect(e.temposMs["vacuum"]).toBeGreaterThanOrEqual(0);
      expect(e.mensagem).toBeNull();
    }
  });

  it("o orv_engine basta para o VACUUM; sem MAINTAIN, o motor falha com o motivo em vez de pular a tabela", async () => {
    // O orv_simulacao usa raw e staging, mas não tem MAINTAIN. O VACUUM, sozinho, só avisaria e seguiria; o motor
    // confere a permissão antes e falha com o motivo, sem rodar nada.
    const comoPapel = async (papel: string) => {
      await conexao.client.query(`set role ${papel}`);
      try {
        await devolverEspacoDaJanela(conexao.db);
      } finally {
        await conexao.client.query("reset role");
      }
    };
    const antes = await ultimoVacuum();
    await expect(comoPapel("orv_simulacao")).rejects.toThrow(/não tem MAINTAIN em raw.extratos/);
    expect(await ultimoVacuum()).toEqual(antes);
    await comoPapel("orv_engine");
    const depois = await ultimoVacuum();
    for (const tabela of TABELAS_DA_JANELA) {
      expect(Date.parse(depois[tabela]!), tabela).toBeGreaterThan(Date.parse(antes[tabela]!));
    }
  });
});

describe("seção 4: anomalia de volume (ADR-0007)", () => {
  // As gravações do beforeAll e a do teste da RN-10, que grava mais um dia depois delas.
  const GRAVADAS = "audit.execucoes where modo = 'gravacao' and situacao <> 'recusada'";

  it("cada gravação guarda a anomalia; com menos de 10 gravações anteriores, nada é marcado", async () => {
    execucoes.forEach((e, i) => {
      expect(e.anomalia?.historico).toBe(i);
      expect(e.anomalia?.anomala).toBe(false);
      expect(e.anomalia?.metricas.novos.volume).toBe(e.contagens["novos"]);
    });
    expect(await contar(`${GRAVADAS} and anomalia is not null`)).toBe(await contar(GRAVADAS));
    expect(await contar(`${GRAVADAS} and (anomalia ->> 'anomala')::boolean`)).toBe(0);
  });

  it("mv_volume_execucoes abre a anomalia de cada gravação, uma linha por métrica", async () => {
    const linhas = await consultar<{
      dia: string;
      metrica: string;
      volume: number;
      anomalo: boolean;
    }>(
      `select dia_negocio::text as dia, metrica, volume, anomalo from analytics.mv_volume_execucoes
       order by dia_negocio, metrica`,
    );
    expect(linhas).toHaveLength((await contar(GRAVADAS))! * Object.keys(METRICAS_DE_VOLUME).length);
    for (const [i, d] of dias.entries()) {
      const novos = linhas.find((l) => l.dia === d.dia && l.metrica === "novos");
      expect(novos).toEqual({
        dia: d.dia,
        metrica: "novos",
        volume: execucoes[i]!.contagens["novos"],
        anomalo: false,
      });
    }
  });

  it(
    "com histórico suficiente, a simulação marca o dia com o triplo dos novos de sempre",
    async () => {
      // Dez gravações de dezembro com um terço dos novos: o dia seguinte, normal, fica com o triplo delas.
      const base = execucoes.map((e) => e.contagens);
      const historico = Array.from({ length: 10 }, (_, i) => {
        const c = base[i % base.length]!;
        return {
          diaNegocio: `2025-12-${String(i + 15).padStart(2, "0")}`,
          modo: "gravacao" as const,
          situacao: "gravada" as const,
          versaoMotor: "0.0.0",
          versaoRegras: "0.0.0",
          contagens: { ...c, novos: Math.round((c["novos"] ?? 0) / 3) },
        };
      }).filter((h) => ![0, 6].includes(new Date(`${h.diaNegocio}T00:00:00Z`).getUTCDay()));
      await conexao.db.insert(schema.execucoes).values(historico);
      const gravadas = await contar(GRAVADAS);
      const dia = sim.avancar();
      const r = await simular(conexao.db, { dia: dia.dia, arquivo: dia.arquivo, texto: dia.csv });
      expect(r.situacao).toBe("simulada");
      expect(r.anomalia?.historico).toBe(gravadas);
      expect(r.anomalia?.metricas.novos.anomalo).toBe(true);
      expect(r.anomalia?.anomala).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    "seção 4 (#109): o dia anômalo é recusado sem a confirmação e gravado com ela, que fica registrada",
    async () => {
      // O histórico de dezembro do teste anterior continua: o dia seguinte também tem o triplo dos novos.
      const dia = sim.avancar();
      expect(dia.gabarito.trava).toBeNull();
      const entrada = { dia: dia.dia, arquivo: dia.arquivo, texto: dia.csv };
      const antes = await contagens();

      const recusada = await gravar(conexao.db, entrada);
      expect(recusada).toMatchObject({
        situacao: "recusada",
        codigoSaida: CODIGOS_DE_SAIDA.recusada_por_anomalia,
      });
      expect(recusada.anomalia?.anomala).toBe(true);
      expect(recusada.mensagem).toMatch(
        /^Volume fora do normal \(novos: .+ por dia útil, faixa normal de /,
      );
      expect(recusada.mensagem).toMatch(/--confirmar-anomalia/);
      // Nada foi para a CRP, mas o funil e os estados ficam na execução, para a conferência do dia.
      expect(await contagens()).toEqual(antes);
      expect(recusada.funil?.contagem.novo).toBeGreaterThan(0);
      expect(
        await consultar(
          "select situacao::text, codigo_saida, anomalia_confirmada_por from audit.execucoes where id = $1",
          [recusada.execucaoId],
        ),
      ).toEqual([{ situacao: "recusada", codigo_saida: 4, anomalia_confirmada_por: null }]);

      // Confirmação em branco não é confirmação.
      const emBranco = await gravar(conexao.db, { ...entrada, confirmacaoDeAnomalia: "  " });
      expect(emBranco.codigoSaida).toBe(CODIGOS_DE_SAIDA.recusada_por_anomalia);

      const quem = "Operador de teste: pico conferido com o ERP";
      const gravada = await gravar(conexao.db, { ...entrada, confirmacaoDeAnomalia: quem });
      expect(gravada).toMatchObject({ situacao: "gravada", codigoSaida: 0 });
      expect(gravada.mensagem).toMatch(/gravado com a confirmação de: Operador de teste/);
      // O dia anterior só foi simulado: o extrato deste traz os novos dele também, e o motor grava todos.
      expect(gravada.contagens["gravados_novos"]).toBeGreaterThanOrEqual(dia.gabarito.novos.length);
      expect(await contar("crp.protocolos")).toBe(
        antes.protocolos! + gravada.contagens["gravados_novos"]!,
      );
      expect(
        await consultar(
          "select anomalia_confirmada_por, (anomalia ->> 'anomala')::boolean as anomala from audit.execucoes where id = $1",
          [gravada.execucaoId],
        ),
      ).toEqual([{ anomalia_confirmada_por: quem, anomala: true }]);

      // #242: a tela Simular repete o último dia gravado. O que sobra para fazer não é o movimento do dia, e a
      // simulação não avalia o volume: antes, os zeros contra o histórico saíam "anômalos".
      const resimulada = await simular(conexao.db, entrada);
      expect(resimulada.situacao).toBe("simulada");
      expect(resimulada.contagens["novos"]).toBe(0);
      expect(resimulada.anomalia).toBeNull();
      expect(
        await consultar("select anomalia from audit.execucoes where id = $1", [
          resimulada.execucaoId,
        ]),
      ).toEqual([{ anomalia: null }]);
    },
    TIMEOUT_MS,
  );

  it(
    "seção 4 (#248): depois de uma recusa pelo volume sem confirmação, o dia seguinte desconta o que ela marcou",
    async () => {
      // Um dia sem gravação, recusado pelo volume dos novos (e só dele), e o dia seguinte simulado.
      const recusado = sim.avancar();
      const dia = sim.avancar();
      const entrada = { dia: dia.dia, arquivo: dia.arquivo, texto: dia.csv };
      const semRecusa = await simular(conexao.db, entrada);
      expect(semRecusa.anomalia?.metricas.novos.jaAvaliado).toBe(0);

      const marcados = Math.max(1, Math.floor(semRecusa.contagens["novos"]! / 2));
      const metrica = (anomalo: boolean) => ({ ...semRecusa.anomalia!.metricas.novos, anomalo });
      await conexao.db.insert(schema.execucoes).values({
        diaNegocio: recusado.dia,
        modo: "gravacao",
        situacao: "recusada",
        codigoSaida: CODIGOS_DE_SAIDA.recusada_por_anomalia,
        versaoMotor: "0.0.0",
        versaoRegras: "0.0.0",
        contagens: { ...semRecusa.contagens, novos: marcados },
        anomalia: {
          ...semRecusa.anomalia!,
          anomala: true,
          metricas: {
            novos: metrica(true),
            atualizados: metrica(false),
            concluidos: metrica(false),
            para_devolucao: metrica(false),
          },
        },
      });
      // Uma simulação recusada não é recusa: só a gravação foi mostrada ao operador.
      await conexao.db.insert(schema.execucoes).values({
        diaNegocio: recusado.dia,
        modo: "simulacao",
        situacao: "simulada",
        versaoMotor: "0.0.0",
        versaoRegras: "0.0.0",
        contagens: { novos: 999_999 },
      });

      const r = await simular(conexao.db, entrada);
      const novos = r.anomalia!.metricas.novos;
      expect(novos.volume).toBe(semRecusa.contagens["novos"]);
      expect(novos.jaAvaliado).toBe(marcados);
      // Os novos contam desde a recusa, um dia útil; os volumes que ela não marcou, desde a última gravação.
      expect(novos.porDiaUtil).toBeCloseTo(novos.volume - marcados, 3);
      expect(r.anomalia!.metricas.atualizados).toEqual(semRecusa.anomalia!.metricas.atualizados);
    },
    TIMEOUT_MS,
  );

  it("seção 4 (#109): o banco só guarda confirmação numa gravação de dia anômalo", async () => {
    // As gravações do beforeAll não são anômalas: o CHECK recusa a confirmação nelas.
    await expect(
      conexao.client.query(
        "update audit.execucoes set anomalia_confirmada_por = 'x' where id = $1",
        [execucoes[0]!.execucaoId],
      ),
    ).rejects.toThrow(/execucoes_confirmacao_so_de_anomalia/);
  });
});

describe("previsão de backlog (#122, ADR-0010)", () => {
  const somar = (abertos: Readonly<Record<string, number>>) =>
    Object.values(abertos).reduce((s, n) => s + n, 0);

  it("cada gravação guarda o acompanhamento por região; com menos de 10 gravações, ainda sem previsão", async () => {
    for (const e of execucoes) {
      expect(e.backlog?.pontos).toEqual([]);
      expect(somar(e.backlog!.abertos)).toBeGreaterThan(0);
    }
    // A foto da última gravação é a CRP de agora (nada gravou depois dela).
    const [ultima] = await consultar<{ abertos: Record<string, number> }>(
      `select backlog -> 'abertos' as abertos from audit.execucoes
       where backlog is not null order by dia_negocio desc limit 1`,
    );
    const crp = await consultar<{ regiao: string; n: number }>(
      `select r.codigo as regiao, count(p.protocolo)::int as n from crp.regioes r
       left join crp.protocolos p on p.regiao = r.codigo and p.destino = 'acompanhamento' group by 1`,
    );
    expect(ultima?.abertos).toEqual(Object.fromEntries(crp.map((c) => [c.regiao, c.n])));

    // O painel abre a foto de cada gravação, uma linha por região.
    const mv = await consultar<{ regiao: string; abertos: number }>(
      "select regiao, abertos from analytics.mv_backlog_diario where dia_negocio = $1",
      [dias[0]!.dia],
    );
    expect(Object.fromEntries(mv.map((l) => [l.regiao, l.abertos]))).toEqual(
      execucoes[0]!.backlog!.abertos,
    );
    expect(await contar("analytics.mv_previsao_backlog")).toBe(0);
  });

  it(
    "com 10 gravações anteriores, a gravação prevê os próximos dias úteis de cada região e do total",
    async () => {
      // Dez gravações de novembro de 2025, com um backlog 5 % menor: a série chega a 15 pontos com as reais.
      const base = execucoes[0]!.backlog!.abertos;
      const novembro = proximosDiasUteis("2025-11-02", 10).map((diaNegocio) => ({
        diaNegocio,
        modo: "gravacao" as const,
        situacao: "gravada" as const,
        versaoMotor: "0.0.0",
        versaoRegras: "0.0.0",
        backlog: {
          modelo: "ingênuo",
          pontos: [],
          abertos: Object.fromEntries(
            Object.entries(base).map(([r, n]) => [r, Math.round(n * 0.95)]),
          ),
        },
      }));
      await conexao.db.insert(schema.execucoes).values(novembro);
      let dia = sim.avancar();
      while (dia.gabarito.trava !== null) dia = sim.avancar();
      const r = await gravar(conexao.db, { dia: dia.dia, arquivo: dia.arquivo, texto: dia.csv });
      expect(r.situacao).toBe("gravada");

      const { abertos, pontos } = r.backlog!;
      expect(pontos).toHaveLength((Object.keys(abertos).length + 1) * 10);
      const total = pontos.filter((p) => p.regiao === TOTAL);
      expect(total.map((p) => p.dia)).toEqual(proximosDiasUteis(dia.dia, 10));
      // O ingênuo repete o backlog de hoje; o erro do 1º dia já tem amostra, o do 10º ainda não.
      expect(total.every((p) => p.previsto === somar(abertos))).toBe(true);
      expect(total[0]!.erroMedio).not.toBeNull();
      expect(total[9]!.erroMedio).toBeNull();

      await atualizarPainel(conexao.db);
      const mv = await consultar<{ dia: string; previsto: string; horizonte: number }>(
        `select dia_referencia::text as dia, previsto::text, horizonte from analytics.mv_previsao_backlog
         where regiao = 'TOTAL' order by horizonte`,
      );
      expect(mv).toHaveLength(10);
      expect(mv[0]).toEqual({ dia: dia.dia, previsto: `${somar(abertos)}.0`, horizonte: 1 });
      expect(await contar("analytics.mv_previsao_backlog")).toBe(pontos.length);
    },
    TIMEOUT_MS,
  );
});
