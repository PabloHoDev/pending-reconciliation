import { describe, expect, it, vi } from "vitest";
import {
  API_DA_NEON,
  restaurarDemo,
  RestauracaoRecusada,
  UrlRecusada,
  urlDoDono,
  type Ramo,
} from "./neon.ts";

const SEED: Ramo = { id: "br-seed", name: "seed", parent_id: null };
const MAIN: Ramo = { id: "br-main", name: "main", parent_id: "br-seed" };

interface Cenario {
  ramos?: Ramo[];
  /** As respostas do POST de restauração, em ordem. */
  restauracoes?: { status: number; corpo: unknown }[];
  /** Os status de cada consulta da operação, em ordem. */
  consultas?: string[];
  listaStatus?: number;
}

function neonFalsa(c: Cenario = {}) {
  const restauracoes = [
    ...(c.restauracoes ?? [
      { status: 200, corpo: { operations: [{ id: "op-1", status: "running" }] } },
    ]),
  ];
  const consultas = [...(c.consultas ?? ["running", "finished"])];
  const buscar = vi.fn<typeof fetch>(async (url, init) => {
    const caminho = String(url).replace(`${API_DA_NEON}/projects/prj-demo`, "");
    if (init?.method === "GET" && caminho === "/branches") {
      return Response.json({ branches: c.ramos ?? [SEED, MAIN] }, { status: c.listaStatus ?? 200 });
    }
    if (init?.method === "POST" && caminho === "/branches/br-main/restore") {
      const r = restauracoes.shift() ?? { status: 500, corpo: {} };
      return Response.json(r.corpo, { status: r.status });
    }
    if (init?.method === "GET" && caminho === "/operations/op-1") {
      return Response.json({ operation: { id: "op-1", status: consultas.shift() ?? "finished" } });
    }
    return new Response(null, { status: 404 });
  });
  return buscar;
}

const restaurar = (
  buscar: typeof fetch,
  extra: Partial<Parameters<typeof restaurarDemo>[0]> = {},
) =>
  restaurarDemo({
    projeto: "prj-demo",
    chave: "chave-de-teste",
    buscar,
    esperar: async () => {},
    intervaloMs: 1_000,
    ...extra,
  });

describe("restauração do demo na Neon (#140, ADR-0016)", () => {
  it("restaura o main a partir do seed e espera a operação terminar", async () => {
    const buscar = neonFalsa();
    const r = await restaurar(buscar);
    expect([r.alvo.name, r.fonte.name, r.operacoes]).toEqual(["main", "seed", ["op-1"]]);
    const post = buscar.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(String(post[0])).toBe(`${API_DA_NEON}/projects/prj-demo/branches/br-main/restore`);
    expect(JSON.parse(post[1]!.body as string)).toEqual({ source_branch_id: "br-seed" });
    expect(new Headers(post[1]!.headers).get("authorization")).toBe("Bearer chave-de-teste");
    // Sem preserve_under_name: nenhum branch de backup nasce da restauração.
    expect(post[1]!.body).not.toMatch(/preserve_under_name/);
    expect(buscar.mock.calls.filter(([u]) => String(u).endsWith("/operations/op-1"))).toHaveLength(
      2,
    );
  });

  it("recusa o main com filhos, sem pedir a restauração", async () => {
    const preview: Ramo = { id: "br-pr-12", name: "preview/pr-12", parent_id: "br-main" };
    const buscar = neonFalsa({ ramos: [SEED, MAIN, preview] });
    await expect(restaurar(buscar)).rejects.toThrow(/main tem filhos \(preview\/pr-12\)/);
    expect(buscar.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("recusa a topologia antiga, com o seed filho do main", async () => {
    const buscar = neonFalsa({
      ramos: [
        { id: "br-main", name: "main", parent_id: null },
        { id: "br-seed", name: "seed", parent_id: "br-main" },
      ],
    });
    await expect(restaurar(buscar)).rejects.toThrow(/main tem filhos \(seed\)/);
  });

  it("avisa quando o main ainda não é filho do seed, e restaura", async () => {
    const avisar = vi.fn();
    const buscar = neonFalsa({ ramos: [SEED, { ...MAIN, parent_id: null }] });
    await restaurar(buscar, { avisar });
    expect(avisar).toHaveBeenCalledWith(expect.stringMatching(/ainda não é filho do seed/));
  });

  it("sem um dos branches, ou com o projeto fora do formato, nem chega à restauração", async () => {
    await expect(restaurar(neonFalsa({ ramos: [SEED] }))).rejects.toThrow(/achados: seed/);
    const buscar = neonFalsa();
    await expect(restaurar(buscar, { projeto: "../outro" })).rejects.toThrow(RestauracaoRecusada);
    await expect(restaurar(buscar, { chave: " " })).rejects.toThrow(/chave da API/);
    expect(buscar).not.toHaveBeenCalled();
    await expect(restaurar(neonFalsa({ listaStatus: 401 }))).rejects.toThrow(/HTTP 401/);
  });

  it("repete o pedido só no 423, quando a Neon está ocupada e nada foi aplicado", async () => {
    const ocupada = { status: 423, corpo: { message: "project already has running operations" } };
    const buscar = neonFalsa({
      restauracoes: [ocupada, ocupada, { status: 200, corpo: { operations: [] } }],
    });
    await restaurar(buscar);
    expect(buscar.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(3);

    const recusada = neonFalsa({
      restauracoes: [{ status: 400, corpo: { message: "preserve_under_name is required" } }],
    });
    await expect(restaurar(recusada)).rejects.toThrow(
      /HTTP 400\): preserve_under_name is required/,
    );
    expect(recusada.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it("operação que falha, ou que não termina no prazo, é recusa", async () => {
    await expect(restaurar(neonFalsa({ consultas: ["running", "failed"] }))).rejects.toThrow(
      /op-1 da Neon terminou como failed/,
    );
    await expect(
      restaurar(neonFalsa({ consultas: Array(10).fill("running") }), { limiteMs: 3_000 }),
    ).rejects.toThrow(/não terminaram em 3 s/);
  });
});

describe("URL do dono de um branch, para as migrations no ar (ADR-0017)", () => {
  const PREVIEW: Ramo = { id: "br-prev", name: "preview/feat/x", parent_id: "br-seed" };
  const URL_DO_DONO =
    "postgresql://neondb_owner:senha@ep-prev.sa-east-1.aws.neon.tech/neondb?sslmode=require";

  /** `aparece`: em que consulta da lista o branch do preview passa a existir (1 = já na primeira). */
  function neonComUrl({ aparece = 1, uriStatus = 200 } = {}) {
    let consultas = 0;
    return vi.fn<typeof fetch>(async (url) => {
      const u = new URL(String(url));
      const caminho = u.pathname.replace("/api/v2/projects/prj-demo", "");
      if (caminho === "/branches") {
        consultas++;
        const ramos = [SEED, MAIN, ...(consultas >= aparece ? [PREVIEW] : [])];
        // A busca da Neon é parcial: devolve também os nomes que só contêm o texto.
        const busca = u.searchParams.get("search") ?? "";
        return Response.json({
          branches: [
            ...ramos,
            { id: "br-outro", name: `${busca}-velho`, parent_id: "br-seed" },
          ].filter((r) => r.name.includes(busca)),
        });
      }
      if (caminho === "/connection_uri") {
        return Response.json(
          uriStatus === 200 ? { uri: URL_DO_DONO } : { message: "sem permissão" },
          {
            status: uriStatus,
          },
        );
      }
      return new Response(null, { status: 404 });
    });
  }

  const pedir = (buscar: typeof fetch, extra: Partial<Parameters<typeof urlDoDono>[0]> = {}) =>
    urlDoDono({
      projeto: "prj-demo",
      chave: "chave-de-teste",
      branch: "preview/feat/x",
      buscar,
      esperar: async () => {},
      ...extra,
    });

  it("acha o branch pelo nome exato e pede a URL direta do dono", async () => {
    const buscar = neonComUrl();
    const r = await pedir(buscar);
    expect(r).toEqual({ ramo: PREVIEW, url: URL_DO_DONO });
    const uri = new URL(String(buscar.mock.calls.at(-1)?.[0]));
    expect(Object.fromEntries(uri.searchParams)).toEqual({
      branch_id: "br-prev",
      database_name: "neondb",
      role_name: "neondb_owner",
      pooled: "false",
    });
  });

  it("espera o branch do preview, que a integração da Vercel cria no deploy", async () => {
    const buscar = neonComUrl({ aparece: 3 });
    await expect(pedir(buscar, { limiteMs: 60_000, intervaloMs: 10_000 })).resolves.toMatchObject({
      ramo: PREVIEW,
    });
  });

  it("desiste quando o branch não aparece no limite, sem pedir URL nenhuma", async () => {
    const buscar = neonComUrl({ aparece: 99 });
    await expect(pedir(buscar, { limiteMs: 20_000, intervaloMs: 10_000 })).rejects.toThrow(
      /não apareceu em 20 s/,
    );
    expect(buscar.mock.calls.some(([u]) => String(u).includes("connection_uri"))).toBe(false);
  });

  it("sem espera, o branch que não existe é recusado na hora", async () => {
    await expect(pedir(neonComUrl({ aparece: 99 }))).rejects.toThrow(/não existe no projeto/);
  });

  it("a recusa da Neon não repete a chave e diz o HTTP", async () => {
    const erro = await pedir(neonComUrl({ uriStatus: 403 })).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(UrlRecusada);
    expect((erro as Error).message).toMatch(/HTTP 403/);
    expect((erro as Error).message).not.toContain("chave-de-teste");
  });

  it.each([
    ["branch com espaço", { branch: "preview/x; drop" }],
    ["papel fora do formato", { papel: "dono'--" }],
    ["projeto fora do formato", { projeto: "../outro" }],
  ])("recusa %s antes de chamar a API", async (_caso, extra) => {
    const buscar = neonComUrl();
    await expect(pedir(buscar, extra)).rejects.toBeInstanceOf(UrlRecusada);
    expect(buscar).not.toHaveBeenCalled();
  });
});
