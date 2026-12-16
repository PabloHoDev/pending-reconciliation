import { createHash } from "node:crypto";
import { normalizarNome } from "@orvalia/db";
import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste } from "@orvalia/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  baseDoDeposito,
  estagiosDoArquivo,
  implantarCrp,
  ImplantacaoRecusada,
  pracaDoParceiro,
  reconstruirLegado,
  type Legado,
  type ResumoImplantacao,
} from "./implantacao.ts";
import { gerarMundo, type Filial } from "./mundo.ts";
import { simulacaoDeReferencia } from "./testing.ts";

describe("regras da implantação", () => {
  const filiais: Filial[] = [
    { codigo: "F001", regiao: "R01", cidade: "Vila Aruã" },
    { codigo: "F002", regiao: "R01", cidade: "Porto Aruã" },
    { codigo: "F003", regiao: "R02", cidade: "Santa Morena" },
  ];

  it('RN-01: região com uma filial só tem a cidade como praça; as outras, o hub "E OUTRAS"', () => {
    expect(pracaDoParceiro({ regiao: "R02", cidadeHub: "Santa Morena" }, filiais)).toBe(
      "Santa Morena",
    );
    expect(pracaDoParceiro({ regiao: "R01", cidadeHub: "Vila Aruã" }, filiais)).toBe(
      "Vila Aruã E OUTRAS",
    );
  });

  it("RN-02: a base sai do ano do depósito", () => {
    expect(baseDoDeposito("2026-01-02")).toBe("2026");
    expect(baseDoDeposito("2025-12-31")).toBe("2024_2025");
    expect(baseDoDeposito("2024-01-01")).toBe("2024_2025");
    expect(() => baseDoDeposito("2023-06-30")).toThrow(/2023 não tem base/);
  });

  it("RN-06: estorno ao parceiro só quando o relacionamento encerra ou contesta", () => {
    expect(estagiosDoArquivo({ area: "RELACIONAMENTO_PARCEIRO", status: "ENCERRADO" })).toEqual({
      estagioHub: "ESTORNO AO PARCEIRO",
      estagioCentral: "FINALIZADO",
    });
    expect(
      estagiosDoArquivo({ area: "APOIO_RELACIONAMENTO", status: "CONTESTADO" }).estagioHub,
    ).toBe("ESTORNO AO PARCEIRO");
    expect(estagiosDoArquivo({ area: "CONFERENCIA_FISCAL", status: "ENCERRADO" })).toEqual({
      estagioHub: "DOSSIÊ ENVIADO",
      estagioCentral: "FINALIZADO",
    });
  });
});

describe("implantarCrp (semente 42, primeiro extrato em 05/01/2026)", () => {
  const TIMEOUT_MS = 180_000;
  let conexao: ConexaoPGlite;
  let legado: Legado;
  let resumo: ResumoImplantacao;

  const consultar = async <T>(sql: string, params: unknown[] = []) =>
    (await conexao.client.query<T>(sql, params)).rows;

  beforeAll(async () => {
    conexao = await criarBancoDeTeste();
    legado = reconstruirLegado(gerarMundo(42), "2026-01-05");
    resumo = await implantarCrp(conexao.db, legado);
  }, TIMEOUT_MS);

  afterAll(async () => {
    await conexao?.fechar();
  });

  it("grava o cadastro inteiro do mundo e a carga inicial", async () => {
    const [n] = await consultar<Record<string, number>>(`select
      (select count(*)::int from crp.regioes) as regioes,
      (select count(*)::int from crp.filiais) as filiais,
      (select count(*)::int from crp.equipe) as equipe,
      (select count(*)::int from crp.parceiros_carteira) as carteira,
      (select count(*)::int from crp.parceiros_fora) as fora,
      (select count(*)::int from crp.protocolos) as protocolos`);
    expect(n).toEqual({
      regioes: legado.mundo.regioes.length,
      filiais: legado.mundo.filiais.length,
      equipe: legado.mundo.equipe.length,
      carteira: legado.mundo.carteira.length,
      fora: 1,
      protocolos: legado.carga.length,
    });
    expect(resumo.dia).toBe("2026-01-02");
    expect(resumo.acompanhamento + resumo.arquivo).toBe(legado.carga.length);
    expect(resumo.acompanhamento).toBeGreaterThan(0);
    expect(resumo.arquivo).toBeGreaterThan(0);
  });

  it("RN-01: o nome normalizado da carteira usa a mesma regra do motor", async () => {
    const linhas = await consultar<{ nome: string; nome_normalizado: string }>(
      "select nome, nome_normalizado from crp.parceiros_carteira",
    );
    for (const l of linhas) expect(l.nome_normalizado).toBe(normalizarNome(l.nome));
  });

  it("RN-11: grava só os parceiros de fora que a CRP já conhece, com o nome normalizado do motor", async () => {
    const linhas = await consultar<{ nome: string; nome_normalizado: string }>(
      "select nome, nome_normalizado from crp.parceiros_fora",
    );
    const conhecidos = legado.mundo.fora.filter((p) => p.conhecidoPelaCrp).map((p) => p.nome);
    expect(linhas.map((l) => l.nome)).toEqual(conhecidos);
    for (const l of linhas) expect(l.nome_normalizado).toBe(normalizarNome(l.nome));
    expect(resumo.parceirosFora).toBe(conhecidos.length);
  });

  it("RN-01: região, praça e analistas do protocolo vêm do cadastro do parceiro", async () => {
    const divergentes = await consultar(`select p.protocolo from crp.protocolos p
      join crp.parceiros_carteira c on c.id = p.parceiro_id
      join crp.equipe h on h.id = c.analista_hub_id
      join crp.equipe x on x.id = c.analista_central_id
      where p.regiao <> c.regiao or p.analista_hub <> h.nome or p.analista_central <> x.nome
         or p.praca not in (c.cidade_hub, c.cidade_hub || ' E OUTRAS')`);
    expect(divergentes).toEqual([]);
    const pracas = await consultar<{ regiao: string; praca: string }>(
      "select distinct regiao, praca from crp.protocolos order by 1",
    );
    const umaFilial = legado.mundo.regioes.filter(
      (r) => legado.mundo.filiais.filter((f) => f.regiao === r.codigo).length === 1,
    );
    for (const r of umaFilial) {
      for (const p of pracas.filter((x) => x.regiao === r.codigo))
        expect(p.praca).toBe(r.cidadeHub);
    }
  });

  it("RN-04/RN-06: o banco concorda com o destino: só os concluídos estão no arquivo", async () => {
    const porDestino = await consultar<{ destino: string; fase: string; n: number }>(
      "select destino, fase, count(*)::int as n from crp.protocolos group by 1, 2 order by 1, 2",
    );
    for (const { destino, fase } of porDestino) {
      expect(fase === "CONCLUIDO", `${destino} ${fase}`).toBe(destino === "arquivo");
    }
  });

  it("RN-05/RN-06: o arquivo tem a conclusão no dia da implantação e os estágios finais", async () => {
    const fora = await consultar(`select protocolo from crp.protocolos where destino = 'arquivo'
      and (data_conclusao <> '2026-01-02' or estagio_central <> 'FINALIZADO'
        or estagio_hub <> case when area in ('RELACIONAMENTO_PARCEIRO', 'APOIO_RELACIONAMENTO')
          and status in ('ENCERRADO', 'CONTESTADO') then 'ESTORNO AO PARCEIRO' else 'DOSSIÊ ENVIADO' end)`);
    expect(fora).toEqual([]);
    const acompanhamento = await consultar(`select protocolo from crp.protocolos
      where destino = 'acompanhamento' and (data_conclusao is not null or estagio_hub is not null
        or estagio_central is not null)`);
    expect(acompanhamento).toEqual([]);
  });

  it("RN-02: a base antiga e a do ano convivem, cada uma pelo ano do depósito", async () => {
    const bases = await consultar<{ base: string }>(
      "select distinct base::text as base from crp.protocolos order by 1",
    );
    expect(bases.map((b) => b.base)).toEqual(["2024_2025", "2026"]);
  });

  it("SCD2: cada protocolo tem um período aberto no dia da implantação, igual ao estado dele", async () => {
    const [r] = await consultar<{
      periodos: number;
      diferentes: number;
      abertos_outro_dia: number;
    }>(
      `select count(*)::int as periodos,
         count(*) filter (where h.area is distinct from p.area or h.status is distinct from p.status
           or h.fase <> p.fase or h.destino <> p.destino)::int as diferentes,
         count(*) filter (where h.valido_ate is not null or h.valido_de <> $1
           or h.execucao_id is not null)::int as abertos_outro_dia
       from crp.protocolos p join crp.protocolos_historico h using (protocolo)`,
      [legado.dia],
    );
    expect(r).toEqual({ periodos: legado.carga.length, diferentes: 0, abertos_outro_dia: 0 });
  });

  it("RN-10: antes da primeira gravação, o painel conta as idades até o dia da implantação (#102)", async () => {
    expect(await consultar("select dia::text from analytics.dia_referencia")).toEqual([
      { dia: legado.dia },
    ]);
    const [r] = await consultar<{ erradas: number; negativas: number }>(
      `select
         count(*) filter (where c.idade_dias <> coalesce(p.data_conclusao, $1::date) - p.data_inicio)::int
           as erradas,
         count(*) filter (where c.idade_dias < 0)::int as negativas
       from analytics.consolidada c join crp.protocolos p using (protocolo)`,
      [legado.dia],
    );
    expect(r).toEqual({ erradas: 0, negativas: 0 });
  });

  it("começa a versão em 1: nada foi atualizado depois de gravado", async () => {
    const [v] = await consultar<{ maior: number }>(
      "select max(versao)::int as maior from crp.protocolos",
    );
    expect(v?.maior).toBe(1);
  });

  it(
    "o legado da simulação de referência que os outros testes leem (testing.ts) é este",
    async () => {
      expect((await simulacaoDeReferencia(0)).legado).toEqual(legado);
    },
    TIMEOUT_MS,
  );

  it("é reprodutível: a mesma semente grava sempre a mesma CRP", async () => {
    const linhas =
      await consultar(`select protocolo, destino, base, regiao, praca, area, status, valor,
      data_deposito::text, data_entrada::text, data_inicio::text, data_conclusao::text, analista_hub,
      analista_central, estagio_hub, estagio_central from crp.protocolos order by protocolo`);
    const hash = createHash("sha256").update(JSON.stringify(linhas)).digest("hex");
    expect(hash).toBe("87e7456e89d82220e47aad96beb950b1c4aa2bcf08ff08504245a40c6276fa81");
  });

  it(
    "recusa uma segunda implantação sem mexer no que já está gravado",
    async () => {
      await expect(implantarCrp(conexao.db, legado)).rejects.toThrow(ImplantacaoRecusada);
      const [n] = await consultar<{ n: number }>("select count(*)::int as n from crp.protocolos");
      expect(n?.n).toBe(legado.carga.length);
    },
    TIMEOUT_MS,
  );

  it("grava como orv_engine, sem deixar o papel ligado na conexão", async () => {
    const [u] = await consultar<{ usuario: string }>("select current_user as usuario");
    expect(u?.usuario).not.toBe("orv_engine");
  });
});
