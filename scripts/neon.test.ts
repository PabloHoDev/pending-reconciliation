import { describe, expect, it, vi } from "vitest";
import { API_DA_NEON, restaurarDemo, RestauracaoRecusada, type Ramo } from "./neon.ts";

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
