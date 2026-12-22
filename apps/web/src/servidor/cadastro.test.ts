import { normalizarNome } from "@orvalia/db";
import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste } from "@orvalia/db/testing";
import { gravar } from "@orvalia/engine/execucao";
import type { DiaSimulado } from "@orvalia/synth";
import { implantarCrp } from "@orvalia/synth";
import { simulacaoDeReferencia } from "@orvalia/synth/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Sessao } from "../lib/personas.ts";
import {
  aplicarNoCadastro,
  avisosParaRevisar,
  cadastrarPelaTela,
  consultarTrilhaDoCadastro,
  lerAliases,
  lerCarteira,
  lerEquipe,
  type AvisoParaRevisar,
} from "./cadastro.ts";

/**
 * O cadastro pela gestão (#132, RN-11, RN-13) sobre a semente 42: implantação e o primeiro dia gravado. O mundo da
 * semente tem um parceiro de fora parecido com a carteira e desconhecido da CRP, que gera o aviso de verdade todo dia:
 * a gestão diz que é dele, e a gravação do segundo dia tem que fazer as linhas dele entrarem pela carteira. O "não é"
 * usa um segundo aviso, incluído na gravação só para este teste.
 */
const TIMEOUT_MS = 600_000;
const AUTOR = "persona Gestão da CRP, IP com hash 000000000000";
const GESTAO: Sessao = { persona: "gestao", emitidaEm: 0 };
const SEGREDO = "segredo-do-limite-de-teste-com-32-caracteres+";

let conexao: ConexaoPGlite;
let segundoDia: DiaSimulado;
/** O aviso de verdade do primeiro dia, que volta no extrato do segundo. */
let real: AvisoParaRevisar;
/** O nome do aviso incluído pelo teste, parecido com um parceiro da carteira, para a decisão "não é". */
const SO_DO_TESTE = "Transportes Ficticios do Teste Ltda";

const consultar = async <T = Record<string, unknown>>(texto: string, params: unknown[] = []) =>
  (await conexao.client.query<T>(texto, params)).rows;

/** Os nomes de parceiro do extrato, normalizados, como o motor os lê. */
function nomesDoExtrato(csv: string): Set<string> {
  const [cabecalho = "", ...linhas] = csv.split(/\r?\n/);
  const coluna = cabecalho.split(";").indexOf("PARCEIRO");
  return new Set(
    linhas.filter((l) => l !== "").map((l) => normalizarNome(l.split(";")[coluna] ?? "")),
  );
}

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
  const ref = await simulacaoDeReferencia(2);
  await implantarCrp(conexao.db, ref.legado);
  const [primeiro, segundo] = ref.dias as [DiaSimulado, DiaSimulado];
  segundoDia = segundo;
  const r = await gravar(conexao.db, {
    dia: primeiro.dia,
    arquivo: primeiro.arquivo,
    texto: primeiro.csv,
  });
  expect(r.situacao).toBe("gravada");
  const noSegundo = nomesDoExtrato(segundo.csv);
  const fila = await avisosParaRevisar(conexao.db);
  [real] = fila.avisos.filter((a) => noSegundo.has(a.nomeNormalizado) && a.parceiroAtivo) as [
    AvisoParaRevisar,
  ];
  const [daCarteira] = await consultar<{ nome: string }>(
    "select nome_normalizado as nome from crp.parceiros_carteira where ativo order by id limit 1",
  );
  await conexao.client.query(
    `insert into audit.avisos (execucao_id, linha, tipo, protocolo, detalhe)
     values ($1, 999999, 'parceiro_parecido', null, $2)`,
    [
      fila.gravacao!.id,
      JSON.stringify({ parceiro: SO_DO_TESTE, parecidoCom: daCarteira!.nome, similaridade: 0.95 }),
    ],
  );
}, TIMEOUT_MS);

afterAll(() => conexao?.fechar());

describe("a fila de avisos (RN-11)", () => {
  it("RN-11: um aviso por nome da última gravação, com o parceiro da carteira e as linhas", async () => {
    const fila = await avisosParaRevisar(conexao.db);
    expect(fila.gravacao?.dia).toBeDefined();
    expect(fila.avisos.map((a) => a.nome)).toEqual(
      expect.arrayContaining([real.nome, SO_DO_TESTE]),
    );
    const [{ n }] = (await consultar<{ n: number }>(
      `select count(*)::int as n from audit.avisos where tipo = 'parceiro_parecido' and execucao_id = $1`,
      [fila.gravacao!.id],
    )) as [{ n: number }];
    expect(fila.avisos.reduce((s, a) => s + a.linhas, 0)).toBe(n);
    for (const aviso of fila.avisos) {
      expect(aviso.parceiroId, aviso.nome).not.toBeNull();
      expect(aviso.similaridade).toBeGreaterThanOrEqual(0.94);
    }
    // O aviso de verdade junta as grafias do mesmo nome: o motor avisa cada linha, a fila cada nome.
    expect(real.linhas).toBeGreaterThan(1);
  });
});

describe("a decisão da gestão (RN-13)", () => {
  it("RN-13: só a gestão decide, e a recusa não toca o cadastro", async () => {
    const aviso = real;
    for (const sessao of [undefined, { persona: "central", emitidaEm: 0 } as const]) {
      const r = await aplicarNoCadastro(
        conexao.db,
        sessao,
        { acao: "decidir_aviso", nome: aviso.nome, decisao: "e_dele" },
        AUTOR,
      );
      expect(r.ok).toBe(false);
    }
    expect(await lerAliases(conexao.db)).toEqual([]);
  });

  it("RN-13: pedido fora do formato e nome fora da fila são recusados", async () => {
    expect(
      await aplicarNoCadastro(conexao.db, GESTAO, { acao: "apagar_tudo" }, AUTOR),
    ).toMatchObject({ ok: false, motivo: "pedido_invalido" });
    expect(
      await aplicarNoCadastro(
        conexao.db,
        GESTAO,
        { acao: "decidir_aviso", nome: "PARCEIRO QUE NUNCA VEIO", decisao: "nao_e" },
        AUTOR,
      ),
    ).toMatchObject({ ok: false, motivo: "nao_encontrado" });
  });

  it(
    "RN-11/RN-13: é dele vira alias e não é vira parceiro de fora; os dois saem da fila, com a trilha",
    async () => {
      const dele = real;
      const naoE = { nome: SO_DO_TESTE, nomeNormalizado: normalizarNome(SO_DO_TESTE) };
      expect(
        await aplicarNoCadastro(
          conexao.db,
          GESTAO,
          // O nome como a pessoa vê na tela; o servidor acha o aviso pelo nome normalizado.
          { acao: "decidir_aviso", nome: dele.nome.toLowerCase(), decisao: "e_dele" },
          AUTOR,
        ),
      ).toMatchObject({ ok: true });
      expect(
        await aplicarNoCadastro(
          conexao.db,
          GESTAO,
          { acao: "decidir_aviso", nome: naoE.nome, decisao: "nao_e" },
          AUTOR,
        ),
      ).toMatchObject({ ok: true });

      expect(await lerAliases(conexao.db)).toEqual([
        expect.objectContaining({
          nome: dele.nome,
          nomeNormalizado: dele.nomeNormalizado,
          parceiro: dele.parceiro,
          incluidoPor: AUTOR,
        }),
      ]);
      const fila = (await avisosParaRevisar(conexao.db)).avisos.map((a) => a.nomeNormalizado);
      expect(fila).not.toContain(dele.nomeNormalizado);
      expect(fila).not.toContain(naoE.nomeNormalizado);

      const trilha = await consultarTrilhaDoCadastro(conexao.db, {
        pagina: 1,
        tamanho: 25,
        deslocamento: 0,
      });
      expect(trilha.linhas.map((l) => [l.tabela, l.operacao, l.nome, l.usuario])).toEqual([
        ["parceiros_fora", "inclusao", naoE.nomeNormalizado, AUTOR],
        ["parceiro_aliases", "inclusao", dele.nomeNormalizado, AUTOR],
      ]);

      // A mesma decisão de novo: o nome já tem lugar no cadastro.
      expect(
        await aplicarNoCadastro(
          conexao.db,
          GESTAO,
          { acao: "decidir_aviso", nome: dele.nome, decisao: "nao_e" },
          AUTOR,
        ),
      ).toMatchObject({ ok: false, motivo: "nao_encontrado" });
    },
    TIMEOUT_MS,
  );

  it(
    "RN-11/RN-13: na gravação seguinte, o aviso decidido some e a grafia do alias entra como da carteira",
    async () => {
      const dele = real;
      const r = await gravar(conexao.db, {
        dia: segundoDia.dia,
        arquivo: segundoDia.arquivo,
        texto: segundoDia.csv,
      });
      expect(r.situacao).toBe("gravada");
      const avisados = await consultar<{ nome: string }>(
        `select distinct detalhe->>'parceiro' as nome from audit.avisos
         where execucao_id = $1 and tipo = 'parceiro_parecido'`,
        [r.execucaoId],
      );
      expect(avisados.map((a) => normalizarNome(a.nome))).not.toContain(dele.nomeNormalizado);

      const porResultado = async (nome: string) =>
        Object.fromEntries(
          (
            await consultar<{ resultado: string; n: number }>(
              `select f.resultado::text as resultado, count(*)::int as n
               from audit.funil_linhas f
               join raw.extratos e on e.execucao_id = f.execucao_id
               join staging.extrato s on s.extrato_id = e.id and s.linha = f.linha
               where f.execucao_id = $1 and s.parceiro_normalizado = $2
               group by 1`,
              [r.execucaoId, nome],
            )
          ).map((l) => [l.resultado, l.n]),
        );
      // A grafia reconhecida passou do item 1 do funil, em todas as linhas dela.
      const doAlias = await porResultado(dele.nomeNormalizado);
      expect(Object.keys(doAlias).length).toBeGreaterThan(0);
      expect(doAlias).not.toHaveProperty("parceiro_fora_da_carteira");

      // Quem nasceu com a grafia do alias nasceu com o cadastro do parceiro dela.
      const nascidos = await consultar<{ parceiro_id: number }>(
        `select distinct p.parceiro_id from crp.protocolos p
         join staging.extrato s on s.protocolo = p.protocolo
         join raw.extratos e on e.id = s.extrato_id
         where e.execucao_id = $1 and s.parceiro_normalizado = $2 and p.data_inicio = $3`,
        [r.execucaoId, dele.nomeNormalizado, segundoDia.dia],
      );
      for (const n of nascidos) expect(n.parceiro_id).toBe(dele.parceiroId);
    },
    TIMEOUT_MS,
  );
});

describe("carteira e equipe (RN-13)", () => {
  it("RN-13: troca o analista do parceiro só por um ativo da equipe e da região certas", async () => {
    const [parceiro] = (await lerCarteira(conexao.db)).filter((p) => p.ativo);
    const equipe = await lerEquipe(conexao.db);
    const deOutraRegiao = equipe.find(
      (e) => e.equipe === "hub" && e.ativo && e.regiao !== parceiro!.regiao,
    );
    const daRegiao = equipe.find(
      (e) =>
        e.equipe === "hub" &&
        e.ativo &&
        e.regiao === parceiro!.regiao &&
        e.id !== parceiro!.analistaHubId,
    );
    const trocar = (analistaId: number) =>
      aplicarNoCadastro(
        conexao.db,
        GESTAO,
        { acao: "trocar_analista", parceiroId: parceiro!.id, equipe: "hub", analistaId },
        AUTOR,
      );
    expect(await trocar(deOutraRegiao!.id)).toMatchObject({
      ok: false,
      motivo: "regra_do_cadastro",
    });
    if (daRegiao === undefined) return;
    expect(await trocar(daRegiao.id)).toMatchObject({ ok: true });
    const [ultima] = (
      await consultarTrilhaDoCadastro(conexao.db, { pagina: 1, tamanho: 25, deslocamento: 0 })
    ).linhas;
    expect(ultima).toMatchObject({
      tabela: "parceiros_carteira",
      operacao: "alteracao",
      mudancas: [{ campo: "Analista do hub", antes: parceiro!.analistaHub, depois: daRegiao.nome }],
    });
  });

  it("RN-13: o analista que responde por parceiro não fica inativo; o parceiro sai e volta à carteira", async () => {
    const [parceiro] = (await lerCarteira(conexao.db)).filter((p) => p.ativo);
    const recusada = await aplicarNoCadastro(
      conexao.db,
      GESTAO,
      { acao: "analista_ativo", analistaId: parceiro!.analistaCentralId, ativo: false },
      AUTOR,
    );
    expect(recusada).toMatchObject({
      ok: false,
      motivo: "regra_do_cadastro",
      mensagem: expect.stringMatching(/^RN-13: .* ainda responde por/),
    });
    for (const ativo of [false, true]) {
      expect(
        await aplicarNoCadastro(
          conexao.db,
          GESTAO,
          { acao: "parceiro_na_carteira", parceiroId: parceiro!.id, ativo },
          AUTOR,
        ),
      ).toMatchObject({ ok: true });
    }
    const [depois] = (await lerCarteira(conexao.db)).filter((p) => p.id === parceiro!.id);
    expect(depois!.ativo).toBe(true);
  });
});

describe("pela tela (ADR-0004)", () => {
  const contexto = ({ segredo = SEGREDO as string | undefined, maximo = 30 } = {}) => ({
    ip: "203.0.113.7",
    segredo,
    limite: { maximo, janelaMs: 10 * 60_000 },
    agora: Date.now(),
  });

  it("a persona que não é a gestão é recusada antes do limite de taxa", async () => {
    const antes = await consultar("select * from demo.limites");
    const r = await cadastrarPelaTela(
      conexao.db,
      { persona: "hub", regiao: "R01", emitidaEm: 0 },
      { acao: "analista_ativo", analistaId: 1, ativo: true },
      contexto(),
    );
    expect(r).toMatchObject({ ok: false, motivo: "persona_sem_cadastro" });
    expect(await consultar("select * from demo.limites")).toEqual(antes);
  });

  it("sem o segredo do limite, o cadastro fica indisponível; com a cota gasta, também", async () => {
    const pedido = { acao: "analista_ativo", analistaId: 1, ativo: true };
    expect(
      await cadastrarPelaTela(conexao.db, GESTAO, pedido, { ...contexto(), segredo: undefined }),
    ).toMatchObject({ ok: false, motivo: "indisponivel" });
    expect(
      await cadastrarPelaTela(conexao.db, GESTAO, pedido, contexto({ maximo: 1 })),
    ).toMatchObject({
      ok: true,
    });
    expect(
      await cadastrarPelaTela(conexao.db, GESTAO, pedido, contexto({ maximo: 1 })),
    ).toMatchObject({
      ok: false,
      motivo: "limite_de_taxa",
    });
  });
});
