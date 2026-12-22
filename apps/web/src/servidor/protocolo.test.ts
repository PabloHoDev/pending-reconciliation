import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste } from "@orvalia/db/testing";
import { gravar } from "@orvalia/engine/execucao";
import { implantarCrp } from "@orvalia/synth";
import { simulacaoDeReferencia } from "@orvalia/synth/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lerPaginacao } from "../lib/paginacao.ts";
import { consultarAlteracoes, FUSO_DA_AUDITORIA } from "./auditoria.ts";
import { editarCampoDaEquipe } from "./autorizacao.ts";
import { lerProtocoloDaCrp } from "./protocolo.ts";

/**
 * O protocolo e a auditoria (#130) sobre a semente 42: implantação e dois dias gravados, mais duas edições das equipes
 * num protocolo. A linha do tempo e a trilha têm que bater com o banco.
 */
const TIMEOUT_MS = 600_000;
const AUTOR = "persona Analista da Central, IP com hash 000000000000";

let conexao: ConexaoPGlite;
/** Um protocolo que a gravação mudou de período (área, status ou destino) nos dois dias. */
let mudou: string;
let editado: string;

const consultar = async <T = Record<string, unknown>>(texto: string, params: unknown[] = []) =>
  (await conexao.client.query<T>(texto, params)).rows;

const hojeNoFuso = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: FUSO_DA_AUDITORIA }).format(new Date());

beforeAll(async () => {
  conexao = await criarBancoDeTeste();
  const ref = await simulacaoDeReferencia(2);
  await implantarCrp(conexao.db, ref.legado);
  for (const dia of ref.dias) {
    const r = await gravar(conexao.db, { dia: dia.dia, arquivo: dia.arquivo, texto: dia.csv });
    expect(r.situacao).toBe("gravada");
  }
  [{ protocolo: mudou }] = (await consultar<{ protocolo: string }>(
    `select protocolo from crp.protocolos_historico group by protocolo
     order by count(*) desc, protocolo limit 1`,
  )) as [{ protocolo: string }];
  const [alvo] = await consultar<{ protocolo: string; versao: number }>(
    "select protocolo, versao from crp.protocolos where destino = 'acompanhamento' order by protocolo limit 1",
  );
  editado = alvo!.protocolo;
  let versao = alvo!.versao;
  for (const valor of ["cobrado por telefone", "aguardando comprovante"]) {
    const r = await editarCampoDaEquipe(
      conexao.db,
      { persona: "central", emitidaEm: 0 },
      { protocolo: editado, campo: "obsCentral", valor, versao },
      AUTOR,
    );
    if (!r.ok) throw new Error(`Edição recusada: ${r.motivo}`);
    versao = r.versao;
  }
}, TIMEOUT_MS);

afterAll(() => conexao?.fechar());

describe("linha do tempo do protocolo (#130)", () => {
  it("RN-04: um período por linha do histórico, na ordem, contínuos e terminando no estado de agora", async () => {
    const lido = (await lerProtocoloDaCrp(conexao.db, mudou))!;
    const banco = await consultar<Record<string, unknown>>(
      `select valido_de::text as de, valido_ate::text as ate, area::text as area, status::text as status,
         fase::text as fase, destino::text as destino, execucao_id::text as "execucaoId"
       from crp.protocolos_historico where protocolo = $1 order by valido_de, id`,
      [mudou],
    );
    expect(lido.periodos).toEqual(banco);
    expect(lido.periodos.length).toBeGreaterThan(1);
    for (let i = 1; i < lido.periodos.length; i++) {
      expect(lido.periodos[i]!.de).toBe(lido.periodos[i - 1]!.ate);
    }
    const ultimo = lido.periodos.at(-1)!;
    expect(ultimo.ate).toBeNull();
    const { ficha } = lido;
    expect(ultimo).toMatchObject({
      area: ficha.area,
      status: ficha.status,
      fase: ficha.fase,
      destino: ficha.destino,
    });
    // Todo período depois do primeiro foi aberto por uma gravação.
    expect(lido.periodos.slice(1).every((p) => p.execucaoId !== null)).toBe(true);
  });

  it("a ficha traz os dados de agora, com o nome do parceiro", async () => {
    const { ficha } = (await lerProtocoloDaCrp(conexao.db, editado))!;
    const [banco] = await consultar<Record<string, unknown>>(
      `select pc.nome, p.valor::float8 as valor, p.obs_central, p.versao::int as versao
       from crp.protocolos p join crp.parceiros_carteira pc on pc.id = p.parceiro_id where p.protocolo = $1`,
      [editado],
    );
    expect(ficha).toMatchObject({
      protocolo: editado,
      parceiro: banco!["nome"],
      valor: banco!["valor"],
      obsCentral: "aguardando comprovante",
      versao: banco!["versao"],
    });
  });

  it("protocolo fora da CRP não existe", async () => {
    expect(await lerProtocoloDaCrp(conexao.db, "RP-2026-9999999")).toBeUndefined();
  });
});

describe("auditoria (#130)", () => {
  const pagina = lerPaginacao({ tamanho: "25" });

  it("RN-09: as edições das equipes aparecem com o antes, o depois e quem fez, da mais recente para a mais antiga", async () => {
    const r = await consultarAlteracoes(
      conexao.db,
      { protocolo: editado, origem: "usuario" },
      pagina,
    );
    expect(r.total).toBe(2);
    expect(r.linhas.map((l) => [l.campo, l.depois, l.usuario])).toEqual([
      ["obs_central", "aguardando comprovante", AUTOR],
      ["obs_central", "cobrado por telefone", AUTOR],
    ]);
    expect(r.linhas[0]!.antes).toBe("cobrado por telefone");
    expect(r.linhas.every((l) => l.execucaoId === null)).toBe(true);
  });

  it("as do motor trazem a execução e o dia de negócio dela", async () => {
    const r = await consultarAlteracoes(conexao.db, { protocolo: mudou, origem: "motor" }, pagina);
    const [banco] = await consultar<{ n: number }>(
      "select count(*)::int as n from audit.alteracoes where protocolo = $1 and origem = 'motor'",
      [mudou],
    );
    expect(r.total).toBe(banco!.n);
    expect(r.total).toBeGreaterThan(0);
    for (const l of r.linhas) {
      expect(l.execucaoId).not.toBeNull();
      expect(l.diaDeNegocio).toMatch(/^2026-\d{2}-\d{2}$/);
      expect(l.usuario).toBeNull();
    }
  });

  it("cada filtro conta igual ao banco, e as páginas juntas dão o total", async () => {
    const [porCampo] = await consultar<{ n: number }>(
      "select count(*)::int as n from audit.alteracoes where campo = 'status'",
    );
    expect((await consultarAlteracoes(conexao.db, { campo: "status" }, pagina)).total).toBe(
      porCampo!.n,
    );
    const [todas] = await consultar<{ n: number }>(
      "select count(*)::int as n from audit.alteracoes",
    );
    const primeira = await consultarAlteracoes(conexao.db, {}, pagina);
    const segunda = await consultarAlteracoes(
      conexao.db,
      {},
      lerPaginacao({ tamanho: "25", pagina: "2" }),
    );
    expect(primeira.total).toBe(todas!.n);
    expect(primeira.linhas).toHaveLength(25);
    const ids = [...primeira.linhas, ...segunda.linhas].map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    const ems = [...primeira.linhas, ...segunda.linhas].map((l) => l.em);
    expect([...ems].sort().reverse()).toEqual(ems);
  });

  it("o período é o dia em que a alteração entrou na trilha, no fuso de Brasília", async () => {
    const hoje = hojeNoFuso();
    const [todas] = await consultar<{ n: number }>(
      "select count(*)::int as n from audit.alteracoes",
    );
    expect((await consultarAlteracoes(conexao.db, { de: hoje, ate: hoje }, pagina)).total).toBe(
      todas!.n,
    );
    expect((await consultarAlteracoes(conexao.db, { de: "2099-01-01" }, pagina)).total).toBe(0);
    expect((await consultarAlteracoes(conexao.db, { ate: "2000-01-01" }, pagina)).total).toBe(0);
  });
});
