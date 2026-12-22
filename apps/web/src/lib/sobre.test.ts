import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROTAS } from "./rotas.ts";
import { ADRS, CAMADAS, LINKS_DO_CODIGO, noRepositorio, ROTEIRO } from "./sobre.ts";

const raiz = new URL("../../../../", import.meta.url);
const ler = (caminho: string) => readFileSync(new URL(caminho, raiz), "utf8");

describe("conteúdo das telas Início e Sobre (#134)", () => {
  it("lista todos os ADRs de docs/adr, com o número e o título de cada arquivo", () => {
    const arquivos = readdirSync(new URL("docs/adr/", raiz))
      .filter((f) => /^\d{4}-.*\.md$/.test(f))
      .sort();
    expect(ADRS.map((a) => a.arquivo)).toEqual(arquivos);
    for (const adr of ADRS) {
      const titulo = ler(`docs/adr/${adr.arquivo}`).split("\n")[0]!.replaceAll("`", "");
      expect(titulo, adr.arquivo).toMatch(new RegExp(`^# ADR-${adr.numero} · `));
      expect(adr.arquivo.startsWith(adr.numero)).toBe(true);
    }
  });

  it("as camadas são os schemas do modelo de dados, na mesma ordem", () => {
    // A tabela das camadas é a da introdução, antes da seção 1.
    const modelo = ler("docs/modelo-de-dados.md").split(/^## 1\./m)[0]!;
    const doDocumento = [...modelo.matchAll(/^\| `([a-z]+)` +\|/gm)].map((m) => m[1]);
    expect(CAMADAS.map((c) => c.schema)).toEqual(doDocumento);
  });

  it("os links do código apontam para caminhos que existem", () => {
    for (const link of LINKS_DO_CODIGO) {
      expect(existsSync(new URL(link.caminho, raiz)), link.caminho).toBe(true);
    }
  });

  it("noRepositorio usa blob para arquivo e tree para pasta", () => {
    expect(noRepositorio("docs/telas.md")).toMatch(/\/blob\/main\/docs\/telas\.md$/);
    expect(noRepositorio("packages/engine")).toMatch(/\/tree\/main\/packages\/engine$/);
  });

  it("o roteiro tem os 5 passos de telas.md e só leva a telas prontas", () => {
    expect(ROTEIRO).toHaveLength(5);
    const prontas = new Set(ROTAS.filter((r) => r.pronta).map((r) => r.href));
    for (const passo of ROTEIRO) {
      if (passo.href !== "/entrar") expect(prontas.has(passo.href), passo.href).toBe(true);
    }
  });
});
