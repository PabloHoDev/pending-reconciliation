import { createHash } from "node:crypto";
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
import { gravar, simular, type ResultadoDaExecucao } from "./execucao.ts";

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

/**
 * O conteúdo de todas as tabelas de `crp`, `audit`, `raw` e `staging`, num hash. Ficam de fora o que muda a cada
 * rodada sem mudar o resultado: identificadores gerados (`uuid` e identidade), carimbos de tempo e os tempos por
 * etapa. As linhas entram ordenadas pelo próprio conteúdo, então a ordem de inserção não importa.
 */
async function hashDoBanco(): Promise<string> {
  const colunas = await consultar<{ tabela: string; coluna: string }>(`
    select c.table_schema || '.' || c.table_name as tabela, c.column_name as coluna
    from information_schema.columns c
    join information_schema.tables t using (table_schema, table_name)
    where c.table_schema in ('crp', 'audit', 'raw', 'staging') and t.table_type = 'BASE TABLE'
      and c.data_type <> 'uuid' and c.data_type not like 'timestamp%' and c.is_identity = 'NO'
      and c.column_name <> 'tempos_ms'
    order by 1, c.ordinal_position`);
  const porTabela = Map.groupBy(colunas, (c) => c.tabela);
  const hash = createHash("sha256");
  for (const [tabela, cols] of [...porTabela].sort(([a], [b]) => a.localeCompare(b))) {
    const lista = cols.map((c) => `'${c.coluna}', "${c.coluna}"`).join(", ");
    const [linha] = await consultar<{ conteudo: string | null }>(
      `select string_agg(x, E'\\n' order by x) as conteudo
       from (select jsonb_build_object(${lista})::text as x from ${tabela}) t`,
    );
    hash.update(`${tabela}\n${linha?.conteudo ?? ""}\n`);
  }
  return hash.digest("hex");
}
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
  hashDepoisDaGravacao = await hashDoBanco();
}, TIMEOUT_MS);

afterAll(() => conexao?.fechar());

describe(`gravar ${DIAS} dias seguidos (semente 42)`, () => {
  it("o banco depois dos dias gravados não muda sem querer (equivalência das otimizações, #61)", () => {
    // Mudou o resultado de propósito (regra, gerador ou esquema)? Confira e atualize este hash no mesmo commit.
    expect(hashDepoisDaGravacao).toBe(
      "d3f0c1c3b6f2267b7197f35585f67da9a3d2b3f6f9d0c3c919398b64572d3832",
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
      data_conclusao: string | null;
      estagio_hub: string | null;
      cadastro_ok: boolean;
    }>(
      `select p.protocolo, p.base::text, p.data_conclusao::text, p.estagio_hub,
         p.regiao = c.regiao and p.analista_hub = h.nome and p.analista_central = e.nome as cadastro_ok
       from crp.protocolos p
       join crp.parceiros_carteira c on c.id = p.parceiro_id
       join crp.equipe h on h.id = c.analista_hub_id
       join crp.equipe e on e.id = c.analista_central_id
       where p.protocolo = any($1)`,
      [primeiro],
    );
    expect(nascidos).toHaveLength(primeiro.length);
    for (const n of nascidos) {
      expect(n).toMatchObject({ base: "2026", estagio_hub: null, cadastro_ok: true });
    }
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
