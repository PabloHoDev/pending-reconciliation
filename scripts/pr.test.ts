import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  checarAssinatura,
  checarCorpo,
  checarPr,
  checarTitulo,
  semCodigo,
  semComentarios,
  textoDaSecao,
} from "./pr.ts";

const TEMPLATE = readFileSync(
  new URL("../.github/pull_request_template.md", import.meta.url),
  "utf8",
);

const preencher = (template: string) =>
  template
    .replace(
      "<!-- Resumo em 2 a 5 itens. Qual problema resolve e qual a abordagem. -->",
      "- Confere o título do PR no CI.",
    )
    .replace('<!-- RN-xx de docs/negocio-orvalia.md, ou "nenhuma". -->', "Nenhuma.")
    .replace(/Closes #\s*$/, "Closes #67\n");

describe("checarTitulo", () => {
  it.each([
    "feat(engine): aplica o funil de novos protocolos (RN-01)",
    "fix: endurece o acesso ao banco (auditoria de segurança)",
    "docs(adr): ADR-0004 · segurança do demo público",
    "chore(deps-dev): bump @types/node from 24.19.2 to 24.19.4 in the dependencias group",
    "ci: bump actions/setup-node from 7.1.0 to 7.2.0",
    "feat(db)!: troca a chave do protocolo",
  ])("aceita %s", (titulo) => {
    expect(checarTitulo(titulo)).toEqual([]);
  });

  it.each([
    "Feat/resolucao entidades",
    "Update README.md",
    "feat:sem espaço",
    "feat: ",
    "feat(): escopo vazio",
  ])("recusa %s", (titulo) => {
    expect(checarTitulo(titulo)).toHaveLength(1);
  });

  it("recusa tipo e escopo fora da lista, dizendo quais valem", () => {
    expect(checarTitulo("feature(engine): algo")[0]).toMatch(/Tipo "feature".*feat, fix/);
    expect(checarTitulo("feat(motor): algo")[0]).toMatch(/Escopo "motor".*engine, synth/);
  });
});

describe("semComentarios", () => {
  it("tira comentários até não sobrar nenhum, inclusive os montados por outros", () => {
    expect(semComentarios("a<!-- x -->b<!-<!---->- y -->c")).toBe("abc");
  });

  it("um comentário sem fecho esconde o resto, como no GitHub", () => {
    expect(semComentarios("a\n<!-- sem fecho\nb")).toBe("a\n");
  });
});

describe("semCodigo", () => {
  it("tira trechos e blocos de código", () => {
    expect(semCodigo("um `Closes #` aqui\n```\nCloses #\n```\nfim")).toBe("um  aqui\n\nfim");
  });
});

describe("textoDaSecao", () => {
  it("devolve o texto até a próxima seção, sem o comentário", () => {
    const corpo = "## O que muda\r\n\r\n<!-- dica -->\r\n- item\r\n\r\n## Outra\r\n\r\nx";
    expect(textoDaSecao(corpo, "O que muda")).toBe("- item");
    expect(textoDaSecao(corpo, "Outra")).toBe("x");
    expect(textoDaSecao(corpo, "Não existe")).toBeUndefined();
  });
});

describe("checarCorpo", () => {
  it("aceita o template preenchido", () => {
    expect(checarCorpo(preencher(TEMPLATE))).toEqual([]);
  });

  it("recusa o template intocado: seções só com o comentário e Closes sem número", () => {
    expect(checarCorpo(TEMPLATE)).toEqual([
      'A seção "O que muda" está sem texto, só com o comentário do template.',
      'A seção "Regras de negócio afetadas" está sem texto, só com o comentário do template.',
      'Há um "Closes #" ou "Refs #" sem número de issue.',
      'Falta a issue: "Closes #N" (fecha) ou "Refs #N" (só referencia).',
    ]);
  });

  it("recusa corpo vazio", () => {
    expect(checarCorpo("  \n")).toEqual(["Corpo vazio. Preencha o template do PR."]);
  });

  it("recusa corpo sem as seções do template", () => {
    expect(checarCorpo("Ajustes.\n\nCloses #1")).toEqual([
      'Falta a seção "## O que muda" do template.',
      'Falta a seção "## Regras de negócio afetadas" do template.',
    ]);
  });

  it("aceita Refs #N no lugar de Closes, em qualquer caixa", () => {
    expect(checarCorpo(preencher(TEMPLATE).replace("Closes #67", "refs #67"))).toEqual([]);
  });

  it("recusa um Closes sem número mesmo com outro numerado", () => {
    expect(checarCorpo(preencher(TEMPLATE) + "\nCloses #\n")).toEqual([
      'Há um "Closes #" ou "Refs #" sem número de issue.',
    ]);
  });
});

describe("checarCorpo e o texto que não aparece", () => {
  it("ignora um Closes # citado em código, como na explicação do próprio check (#76)", () => {
    const corpo = preencher(TEMPLATE).replace(
      "- Confere o título do PR no CI.",
      "- Um `Closes #` sem número também é recusado.",
    );
    expect(checarCorpo(corpo)).toEqual([]);
  });

  it("não aceita como issue um Closes #N que só está em código ou comentário", () => {
    const corpo = preencher(TEMPLATE).replace("Closes #67", "`Closes #67` <!-- Refs #67 -->");
    expect(checarCorpo(corpo)).toEqual([
      'Falta a issue: "Closes #N" (fecha) ou "Refs #N" (só referencia).',
    ]);
  });
});

describe("checarPr", () => {
  it("do Dependabot, confere só o título: o corpo é gerado", () => {
    expect(
      checarPr({ titulo: "ci: bump x from 1 to 2", corpo: "Bumps x.", autor: "dependabot[bot]" }),
    ).toEqual([]);
    expect(checarPr({ titulo: "Bump x", corpo: "", autor: "dependabot[bot]" })).toHaveLength(1);
  });

  it("de pessoa, confere título e corpo juntos", () => {
    expect(checarPr({ titulo: "Feat/x", corpo: "", autor: "alguem" })).toHaveLength(2);
  });
  it("recusa a assinatura de ferramenta no corpo, mesmo em código, porque ela iria para o commit (#178)", () => {
    const assinatura = `_${["Generated", "by"].join(" ")} [Claude Code](https://claude.ai/code)_`;
    const recusa = (linha: string) =>
      `Tire a assinatura de ferramenta do corpo (ela iria para o commit da main): "${linha}".`;
    const pr = (corpo: string) =>
      checarPr({ titulo: "ci: recusa a assinatura", corpo, autor: "alguem" });
    expect(pr(`${preencher(TEMPLATE)}\n---\n${assinatura}\n`)).toEqual([recusa(assinatura)]);
    expect(pr(`${preencher(TEMPLATE)}\n\`${assinatura}\`\n`)).toEqual([
      recusa(`\`${assinatura}\``),
    ]);
    expect(checarAssinatura(preencher(TEMPLATE))).toEqual([]);
  });
});
