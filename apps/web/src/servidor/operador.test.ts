import { existsSync, readFileSync } from "node:fs";
import { schema } from "@orvalia/db";
import type { ConexaoPGlite } from "@orvalia/db/client";
import { criarBancoDeTeste, TIMEOUT_BANCO_MS } from "@orvalia/db/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { lerDefeitos, programarDefeito, removerDefeito } from "./defeitos.ts";
import { executarAcaoDoOperador, WORKFLOWS } from "./despacho.ts";
import {
  concluirLogin,
  ENDERECOS_DO_GITHUB,
  iniciarLogin,
  lerConfiguracaoDoGithub,
  lerEnderecosDoGithub,
  LOGIN_DO_GITHUB,
  PRAZO_DO_GITHUB_MS,
  type ConfiguracaoDoGithub,
} from "./github.ts";
import {
  autorizarOperador,
  RECUSA_DO_OPERADOR,
  SESSAO_DO_OPERADOR,
  type SessaoDoOperador,
} from "./operador.ts";
import { abrir, abrirComo, selar, selarComo } from "./selo.ts";

const SEGREDO = "segredo-da-sessao-de-teste-com-mais-de-32-caracteres";
const OPERADOR_ID = "1001";
const AGORA = Date.UTC(2026, 0, 7, 12);

const operador: SessaoDoOperador = {
  githubId: 1001,
  login: "operador",
  avatar: null,
  emitidaEm: AGORA,
};
const outraConta: SessaoDoOperador = {
  githubId: 2002,
  login: "operador",
  avatar: null,
  emitidaEm: AGORA,
};
/** Quem não é operador: sem sessão, outra conta (mesmo com o login igual) e o servidor sem OPERATOR_GITHUB_ID. */
const RECUSADOS: [string, SessaoDoOperador | undefined, string | undefined][] = [
  ["visitante sem sessão", undefined, OPERADOR_ID],
  ["outra conta do GitHub, com o mesmo login", outraConta, OPERADOR_ID],
  ["servidor sem OPERATOR_GITHUB_ID", operador, undefined],
];

const config: ConfiguracaoDoGithub = {
  clientId: "Iv1.cliente",
  clientSecret: "s".repeat(40),
  operadorId: OPERADOR_ID,
  enderecos: ENDERECOS_DO_GITHUB,
};

describe("configuração do GitHub (#133)", () => {
  it("exige o OAuth App e um ID numérico; sem eles, o login fica fora do ar", () => {
    const env = { AUTH_GITHUB_ID: "id", AUTH_GITHUB_SECRET: "segredo", OPERATOR_GITHUB_ID: "1001" };
    expect(lerConfiguracaoDoGithub(env)).toEqual({
      clientId: "id",
      clientSecret: "segredo",
      operadorId: "1001",
      enderecos: ENDERECOS_DO_GITHUB,
    });
    expect(lerConfiguracaoDoGithub({ ...env, OPERATOR_GITHUB_ID: "operador" })).toBeUndefined();
    expect(lerConfiguracaoDoGithub({ ...env, OPERATOR_GITHUB_ID: "" })).toBeUndefined();
    expect(lerConfiguracaoDoGithub({ ...env, AUTH_GITHUB_SECRET: undefined })).toBeUndefined();
  });
});

describe("dublê do GitHub nos testes de ponta a ponta (#179)", () => {
  it("sem a variável, o login vai ao GitHub de verdade", () => {
    expect(lerEnderecosDoGithub({})).toEqual(ENDERECOS_DO_GITHUB);
    expect(ENDERECOS_DO_GITHUB.autorizar).toBe("https://github.com/login/oauth/authorize");
  });

  it("só na máquina e num endereço de loopback: o dublê responde pelos três endereços", () => {
    expect(
      lerEnderecosDoGithub({ ORV_AMBIENTE: "local", ORV_GITHUB_DUBLE: "http://127.0.0.1:5435" }),
    ).toEqual({
      autorizar: "http://127.0.0.1:5435/login/oauth/authorize",
      trocarOCodigo: "http://127.0.0.1:5435/login/oauth/access_token",
      usuario: "http://127.0.0.1:5435/user",
    });
    expect(
      lerEnderecosDoGithub({ ORV_AMBIENTE: "local", ORV_GITHUB_DUBLE: "http://[::1]:5435/" }),
    ).toMatchObject({ usuario: "http://[::1]:5435/user" });
  });

  it.each([
    ["em preview", { ORV_AMBIENTE: "preview", ORV_GITHUB_DUBLE: "http://127.0.0.1:5435" }],
    ["em produção", { ORV_AMBIENTE: "producao", ORV_GITHUB_DUBLE: "http://127.0.0.1:5435" }],
    ["sem dizer o ambiente", { ORV_GITHUB_DUBLE: "http://127.0.0.1:5435" }],
    ["fora da máquina", { ORV_AMBIENTE: "local", ORV_GITHUB_DUBLE: "http://dubles.exemplo" }],
    ["com https", { ORV_AMBIENTE: "local", ORV_GITHUB_DUBLE: "https://127.0.0.1:5435" }],
    ["com caminho", { ORV_AMBIENTE: "local", ORV_GITHUB_DUBLE: "http://127.0.0.1:5435/x" }],
    ["inválido", { ORV_AMBIENTE: "local", ORV_GITHUB_DUBLE: "127.0.0.1:5435" }],
  ])("%s, a variável desliga o login em vez de mandar o operador a outro endereço", (_, env) => {
    expect(lerEnderecosDoGithub(env)).toBeUndefined();
    const oauth = { AUTH_GITHUB_ID: "id", AUTH_GITHUB_SECRET: "segredo", OPERATOR_GITHUB_ID: "1" };
    expect(lerConfiguracaoDoGithub({ ...oauth, ...env })).toBeUndefined();
  });
});

describe("login com GitHub (ADR-0004, item 5)", () => {
  it("manda ao GitHub o state e o desafio PKCE, sem pedir escopo", () => {
    const { url, login } = iniciarLogin(config, "https://demo.exemplo", AGORA);
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(u.searchParams.get("state")).toBe(login.estado);
    expect(u.searchParams.get("redirect_uri")).toBe("https://demo.exemplo/operador/retorno");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("code_challenge")).not.toBe(login.verificador);
    expect(u.searchParams.has("scope")).toBe(false);
    expect(iniciarLogin(config, "https://demo.exemplo", AGORA).login.estado).not.toBe(login.estado);
  });

  /** Um GitHub de mentira: troca o código pelo token e devolve a conta pedida. */
  function github(conta: { id: number; login: string; avatar_url?: string | null }) {
    return vi.fn<typeof fetch>(async (url) =>
      String(url).includes("access_token")
        ? Response.json({ access_token: "gho_token" })
        : Response.json(conta),
    );
  }

  it("a conta do operador é reconhecida pelo ID numérico", async () => {
    const { login } = iniciarLogin(config, "https://demo.exemplo", AGORA);
    const buscar = github({
      id: 1001,
      login: "qualquer-nome",
      avatar_url: "https://avatars.githubusercontent.com/u/1001",
    });
    const r = await concluirLogin(
      config,
      { code: "abc", state: login.estado, origem: "https://demo.exemplo" },
      login,
      buscar,
    );
    expect(r).toEqual({
      ok: true,
      operador: true,
      conta: {
        githubId: 1001,
        login: "qualquer-nome",
        avatar: "https://avatars.githubusercontent.com/u/1001",
      },
    });
    // O código vai com o verificador do PKCE.
    const corpo = buscar.mock.calls[0]![1]!.body as URLSearchParams;
    expect(corpo.get("code_verifier")).toBe(login.verificador);
  });

  it("outra conta, mesmo com o login do operador, continua visitante", async () => {
    const { login } = iniciarLogin(config, "https://demo.exemplo", AGORA);
    const r = await concluirLogin(
      config,
      { code: "abc", state: login.estado, origem: "https://demo.exemplo" },
      login,
      github({ id: 2002, login: "operador" }),
    );
    expect(r).toMatchObject({ ok: true, operador: false });
  });

  it("state diferente, ausente ou sem login em andamento: recusa sem falar com o GitHub", async () => {
    const { login } = iniciarLogin(config, "https://demo.exemplo", AGORA);
    const buscar = github({ id: 1001, login: "operador" });
    for (const [state, emAndamento] of [
      ["x".repeat(43), login],
      [null, login],
      [login.estado, undefined],
    ] as const) {
      expect(
        await concluirLogin(
          config,
          { code: "abc", state, origem: "https://demo.exemplo" },
          emAndamento,
          buscar,
        ),
      ).toEqual({ ok: false, motivo: "estado" });
    }
    expect(buscar).not.toHaveBeenCalled();
  });

  it("o GitHub recusando o código ou fora do ar dá um motivo genérico", async () => {
    const { login } = iniciarLogin(config, "https://demo.exemplo", AGORA);
    const pedido = { code: "abc", state: login.estado, origem: "https://demo.exemplo" };
    const recusa = vi.fn<typeof fetch>(async () =>
      Response.json({ error: "bad_verification_code" }),
    );
    expect(await concluirLogin(config, pedido, login, recusa)).toEqual({
      ok: false,
      motivo: "github",
    });
    const foraDoAr = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await concluirLogin(config, pedido, login, foraDoAr)).toEqual({
      ok: false,
      motivo: "github",
    });
    expect(await concluirLogin(undefined, pedido, login, foraDoAr)).toEqual({
      ok: false,
      motivo: "configuracao",
    });
  });

  it("avatar fora do domínio do GitHub não entra na tela", async () => {
    const { login } = iniciarLogin(config, "https://demo.exemplo", AGORA);
    const r = await concluirLogin(
      config,
      { code: "abc", state: login.estado, origem: "https://demo.exemplo" },
      login,
      github({ id: 1001, login: "operador", avatar_url: "https://rastreio.exemplo/pixel.png" }),
    );
    expect(r).toMatchObject({ ok: true, conta: { avatar: null } });
  });
});

describe("tempo limite nas chamadas ao GitHub (#233)", () => {
  afterEach(() => vi.restoreAllMocks());

  /** Encurta o prazo, para o teste não esperar os 10 s, e guarda o prazo pedido em cada chamada. */
  function prazoCurto() {
    const original = AbortSignal.timeout.bind(AbortSignal);
    return vi.spyOn(AbortSignal, "timeout").mockImplementation(() => original(20));
  }

  /** Um GitHub que nunca responde: como o `fetch`, só termina quando o sinal aborta. */
  const nuncaResponde = (init: RequestInit | undefined) =>
    new Promise<Response>((_, rejeitar) => {
      const sinal = init?.signal;
      sinal?.addEventListener("abort", () => rejeitar(sinal.reason as Error));
    });

  it.each([
    ["na troca do código", "access_token", 1],
    ["na leitura da conta", "/user", 2],
  ])("login, %s: o prazo estourado dá o motivo genérico", async (_, trecho, chamadas) => {
    const prazo = prazoCurto();
    const { login } = iniciarLogin(config, "https://demo.exemplo", AGORA);
    const buscar = vi.fn<typeof fetch>(async (url, init) =>
      String(url).includes(trecho)
        ? nuncaResponde(init)
        : Response.json({ access_token: "gho_token" }),
    );
    expect(
      await concluirLogin(
        config,
        { code: "abc", state: login.estado, origem: "https://demo.exemplo" },
        login,
        buscar,
      ),
    ).toEqual({ ok: false, motivo: "github" });
    expect(buscar).toHaveBeenCalledTimes(chamadas);
    expect(prazo.mock.calls).toEqual(Array(chamadas).fill([PRAZO_DO_GITHUB_MS]));
  });

  it("disparo: avisa que pode ter acontecido e manda conferir a aba Actions, sem repetir", async () => {
    const prazo = prazoCurto();
    const buscar = vi.fn<typeof fetch>((_, init) => nuncaResponde(init));
    expect(
      await executarAcaoDoOperador(operador, OPERADOR_ID, "gravar", "token", buscar),
    ).toMatchObject({
      ok: false,
      mensagem: expect.stringMatching(/pode ter acontecido.*aba Actions/),
    });
    expect(buscar).toHaveBeenCalledTimes(1);
    expect(prazo.mock.calls).toEqual([[PRAZO_DO_GITHUB_MS]]);
  });
});

describe("cookies selados com finalidade própria", () => {
  it("o cookie da persona não abre como operador, nem o do login como persona", () => {
    const persona = selar({ persona: "central", emitidaEm: AGORA }, SEGREDO);
    expect(abrir(persona, SEGREDO, AGORA)).toEqual({ persona: "central", emitidaEm: AGORA });
    expect(abrirComo(SESSAO_DO_OPERADOR, persona, SEGREDO, AGORA)).toBeUndefined();

    const doOperador = selarComo(SESSAO_DO_OPERADOR, operador, SEGREDO);
    expect(abrirComo(SESSAO_DO_OPERADOR, doOperador, SEGREDO, AGORA)).toEqual(operador);
    expect(abrir(doOperador, SEGREDO, AGORA)).toBeUndefined();
    expect(abrirComo(LOGIN_DO_GITHUB, doOperador, SEGREDO, AGORA)).toBeUndefined();
  });

  it("o login em andamento vence em 10 minutos", () => {
    const { login } = iniciarLogin(config, "https://demo.exemplo", AGORA);
    const selado = selarComo(LOGIN_DO_GITHUB, login, SEGREDO);
    expect(abrirComo(LOGIN_DO_GITHUB, selado, SEGREDO, AGORA + 9 * 60_000)).toEqual(login);
    expect(abrirComo(LOGIN_DO_GITHUB, selado, SEGREDO, AGORA + 11 * 60_000)).toBeUndefined();
  });
});

describe("autorizarOperador", () => {
  it("só a sessão com o ID do servidor passa", () => {
    expect(autorizarOperador(operador, OPERADOR_ID)).toEqual({ ok: true, operador });
    for (const [, sessao, id] of RECUSADOS) {
      expect(autorizarOperador(sessao, id)).toEqual({ ok: false, mensagem: RECUSA_DO_OPERADOR });
    }
  });
});

describe("ações pelos workflows (ADR-0014)", () => {
  const disparo = () => vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));

  it.each(RECUSADOS)("%s: cada ação é recusada sem chegar ao GitHub", async (_, sessao, id) => {
    for (const acao of Object.keys(WORKFLOWS)) {
      const buscar = disparo();
      expect(await executarAcaoDoOperador(sessao, id, acao, "token", buscar)).toEqual({
        ok: false,
        mensagem: RECUSA_DO_OPERADOR,
      });
      expect(buscar).not.toHaveBeenCalled();
    }
  });

  it("o operador dispara o workflow certo, na main, com as entradas do contrato", async () => {
    for (const [acao, workflow] of Object.entries(WORKFLOWS)) {
      const buscar = disparo();
      const r = await executarAcaoDoOperador(operador, OPERADOR_ID, acao, "token", buscar);
      expect(r.ok, acao).toBe(true);
      const [url, init] = buscar.mock.calls[0]!;
      expect(String(url)).toBe(
        `https://api.github.com/repos/PabloHoDev/pending-reconciliation/actions/workflows/${workflow.arquivo}/dispatches`,
      );
      expect(JSON.parse(init!.body as string)).toEqual({ ref: "main", inputs: workflow.entradas });
      expect(new Headers(init!.headers).get("authorization")).toBe("Bearer token");
    }
  });

  it("#109: gravar com o motivo manda a confirmação com a conta conferida, e não a do formulário", async () => {
    const buscar = disparo();
    const r = await executarAcaoDoOperador(
      operador,
      OPERADOR_ID,
      "gravar",
      "token",
      buscar,
      "  Pico de novos esperado: fechamento do mês  ",
    );
    expect(r.ok).toBe(true);
    const [, init] = buscar.mock.calls[0]!;
    expect(JSON.parse(init!.body as string)).toEqual({
      ref: "main",
      inputs: {
        etapa: "gravar",
        confirmar_anomalia: "operador (GitHub 1001): Pico de novos esperado: fechamento do mês",
      },
    });
  });

  it("#109: motivo vazio grava sem confirmação; fora de gravar, curto ou com quebra de linha é recusado", async () => {
    const buscar = disparo();
    await executarAcaoDoOperador(operador, OPERADOR_ID, "gravar", "token", buscar, "   ");
    expect(JSON.parse(buscar.mock.calls[0]![1]!.body as string)).toEqual({
      ref: "main",
      inputs: { etapa: "gravar" },
    });

    const recusado = disparo();
    for (const [acao, motivo, mensagem] of [
      ["avancar", "Pico de novos esperado", /só vale para gravar/],
      ["gravar", "curto", /pelo menos 10 caracteres/],
      ["gravar", "Pico de novos\nesperado no mês", /uma linha só/],
      ["gravar", "x".repeat(121), /até 120 caracteres/],
    ] as const) {
      expect(
        await executarAcaoDoOperador(operador, OPERADOR_ID, acao, "token", recusado, motivo),
        `${acao}: ${motivo.slice(0, 20)}`,
      ).toMatchObject({ ok: false, mensagem: expect.stringMatching(mensagem) });
    }
    expect(recusado).not.toHaveBeenCalled();
    // A outra conta continua recusada antes de olhar o motivo.
    expect(
      await executarAcaoDoOperador(
        outraConta,
        OPERADOR_ID,
        "gravar",
        "token",
        recusado,
        "Pico de novos esperado",
      ),
    ).toMatchObject({ ok: false });
    expect(recusado).not.toHaveBeenCalled();
  });

  it("o workflow que já existe aceita o disparo manual com as entradas do contrato (#139)", () => {
    const pasta = new URL("../../../../.github/workflows/", import.meta.url);
    expect(existsSync(new URL("agendamento.yml", pasta))).toBe(true);
    for (const [acao, workflow] of Object.entries(WORKFLOWS)) {
      const arquivo = new URL(workflow.arquivo, pasta);
      // O restauracao.yml chega com o #140; até lá a tela responde que o workflow ainda não existe.
      if (!existsSync(arquivo)) continue;
      const texto = readFileSync(arquivo, "utf8");
      expect(texto, acao).toMatch(/^ {2}workflow_dispatch:/m);
      for (const [entrada, valor] of Object.entries(workflow.entradas)) {
        const bloco = new RegExp(`^ {6}${entrada}:\\n((?: {8}.*\\n)+)`, "m").exec(texto)?.[1];
        expect(bloco, `${acao}: entrada ${entrada}`).toBeDefined();
        const opcoes = /options: \[([^\]]*)\]/
          .exec(bloco ?? "")?.[1]
          ?.split(",")
          .map((o) => o.trim());
        expect(opcoes, `${acao}: ${entrada} = ${valor}`).toContain(valor);
      }
    }
  });

  it("ação fora da lista, token ausente e workflow que ainda não existe", async () => {
    const buscar = disparo();
    expect(
      await executarAcaoDoOperador(operador, OPERADOR_ID, "apagar_tudo", "token", buscar),
    ).toEqual({
      ok: false,
      mensagem: "Ação desconhecida.",
    });
    expect(
      await executarAcaoDoOperador(operador, OPERADOR_ID, "gravar", undefined, buscar),
    ).toMatchObject({
      ok: false,
      mensagem: expect.stringMatching(/ORV_ACOES_TOKEN/),
    });
    expect(buscar).not.toHaveBeenCalled();
    const semWorkflow = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }));
    expect(
      await executarAcaoDoOperador(operador, OPERADOR_ID, "restaurar", "token", semWorkflow),
    ).toMatchObject({
      ok: false,
      mensagem: expect.stringMatching(/restauracao\.yml ainda não existe/),
    });
  });
});

describe("defeitos programados (ADR-0014)", () => {
  let conexao: ConexaoPGlite;

  const defeitos = async () =>
    (
      await conexao.client.query<{ dia: string; defeito: string }>(
        "select dia::text as dia, defeito from erp.defeitos_programados order by dia",
      )
    ).rows;

  beforeAll(async () => {
    conexao = await criarBancoDeTeste();
    await conexao.db
      .insert(schema.calendario)
      .values({ semente: 42, inicio: "2026-01-05", diaNegocioAtual: "2026-01-07" });
  }, TIMEOUT_BANCO_MS);

  afterAll(() => conexao?.fechar());

  beforeEach(async () => {
    await conexao.client.query("delete from erp.defeitos_programados");
    await conexao.client.query(
      "insert into erp.defeitos_programados (dia, defeito) values ('2026-01-06', 'extrato_velho')",
    );
  });

  it.each(RECUSADOS)("%s: não lê, não programa e não remove", async (_, sessao, id) => {
    expect(await lerDefeitos(conexao.db, sessao, id)).toBeUndefined();
    expect(
      await programarDefeito(conexao.db, sessao, id, {
        dia: "2026-01-09",
        defeito: "extrato_filtrado",
      }),
    ).toEqual({ ok: false, mensagem: RECUSA_DO_OPERADOR });
    await programarDefeito(conexao.db, operador, OPERADOR_ID, {
      dia: "2026-01-12",
      defeito: "extrato_velho",
    });
    expect(await removerDefeito(conexao.db, sessao, id, "2026-01-12")).toEqual({
      ok: false,
      mensagem: RECUSA_DO_OPERADOR,
    });
    expect(await defeitos()).toEqual([
      { dia: "2026-01-06", defeito: "extrato_velho" },
      { dia: "2026-01-12", defeito: "extrato_velho" },
    ]);
  });

  it("o operador programa um dia útil depois do atual e vê a lista", async () => {
    expect(
      await programarDefeito(conexao.db, operador, OPERADOR_ID, {
        dia: "2026-01-08",
        defeito: "extrato_filtrado",
      }),
    ).toEqual({ ok: true, mensagem: "Extrato filtrado programado." });
    expect(await lerDefeitos(conexao.db, operador, OPERADOR_ID)).toEqual({
      diaAtual: "2026-01-07",
      programados: [
        { dia: "2026-01-08", defeito: "extrato_filtrado", futuro: true },
        { dia: "2026-01-06", defeito: "extrato_velho", futuro: false },
      ],
    });
  });

  it("recusa dia de hoje, passado, fim de semana, malformado, defeito fora da lista e dia já programado", async () => {
    for (const entrada of [
      { dia: "2026-01-07", defeito: "extrato_filtrado" },
      { dia: "2026-01-02", defeito: "extrato_filtrado" },
      { dia: "2026-01-10", defeito: "extrato_filtrado" },
      { dia: "2026-02-30", defeito: "extrato_filtrado" },
      { dia: "2026-01-09", defeito: "apagar_crp" },
      "2026-01-09",
    ]) {
      expect(
        (await programarDefeito(conexao.db, operador, OPERADOR_ID, entrada)).ok,
        JSON.stringify(entrada),
      ).toBe(false);
    }
    await programarDefeito(conexao.db, operador, OPERADOR_ID, {
      dia: "2026-01-09",
      defeito: "extrato_velho",
    });
    expect(
      await programarDefeito(conexao.db, operador, OPERADOR_ID, {
        dia: "2026-01-09",
        defeito: "extrato_filtrado",
      }),
    ).toEqual({ ok: false, mensagem: "Esse dia já tem um defeito programado. Remova-o antes." });
    expect(await defeitos()).toEqual([
      { dia: "2026-01-06", defeito: "extrato_velho" },
      { dia: "2026-01-09", defeito: "extrato_velho" },
    ]);
  });

  it("remove só o defeito futuro: o de um dia já exportado fica", async () => {
    await programarDefeito(conexao.db, operador, OPERADOR_ID, {
      dia: "2026-01-09",
      defeito: "extrato_velho",
    });
    expect(await removerDefeito(conexao.db, operador, OPERADOR_ID, "2026-01-06")).toMatchObject({
      ok: false,
    });
    expect(await removerDefeito(conexao.db, operador, OPERADOR_ID, "2026-01-09")).toEqual({
      ok: true,
      mensagem: "Defeito removido.",
    });
    expect(await defeitos()).toEqual([{ dia: "2026-01-06", defeito: "extrato_velho" }]);
  });
});
