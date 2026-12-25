import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { entrarComo, entrarComoOperador, expect, test } from "./apoio.ts";

/**
 * Acessibilidade das telas do roteiro (#136, `docs/telas.md`, seção 5): o axe com as regras WCAG 2.0 e 2.1, níveis
 * A e AA (o contraste AA entre elas), nos dois temas, e a tabela editável usada só pelo teclado.
 */

async function semViolacoes(page: Page, tela: string) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const resumo = violations.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.nodes
        .map((n) => n.target.join(" "))
        .slice(0, 3)
        .join(" | ")}`,
  );
  expect(resumo, `violações de acessibilidade em ${tela}`).toEqual([]);
}

/** As telas do roteiro, com os endereços de detalhe lidos da própria aplicação. */
async function telasDoRoteiro(page: Page): Promise<string[]> {
  await page.goto("/painel");
  const execucao = await page
    .getByRole("list", { name: "Anomalias marcadas" })
    .getByRole("link")
    .first()
    .getAttribute("href");
  await page.goto("/acompanhamento?regiao=R03");
  const protocolo = await page
    .getByRole("main")
    .getByRole("link", { name: /^RP-/ })
    .first()
    .getAttribute("href");
  return [
    "/",
    "/painel",
    "/execucoes",
    "/execucoes/simular",
    `${execucao}?aba=devolucao`,
    "/acompanhamento?regiao=R03",
    `${protocolo}`,
    "/auditoria",
    "/cadastro",
    "/operador",
    "/entrar",
    "/erp",
    "/sobre",
  ];
}

for (const tema of ["light", "dark"] as const) {
  test(`telas do roteiro sem violação WCAG AA, tema ${tema === "light" ? "claro" : "escuro"}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: tema });
    for (const tela of await telasDoRoteiro(page)) {
      await page.goto(tela);
      await page.waitForLoadState("networkidle");
      await expect(page.locator("html")).toHaveClass(new RegExp(tema));
      await semViolacoes(page, `${tela} (${tema})`);
    }
  });
}

test("a tela do hub, editável, também passa no axe", async ({ page }) => {
  await entrarComo(page, "hub", "R03");
  await page.goto("/acompanhamento");
  await semViolacoes(page, "/acompanhamento como hub R03");
});

for (const tema of ["light", "dark"] as const) {
  const nome = tema === "light" ? "claro" : "escuro";

  test(`o cadastro da gestão, com a fila de decisões, passa no axe, tema ${nome}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: tema });
    await entrarComo(page, "gestao");
    await page.goto("/cadastro");
    await expect(page.getByRole("columnheader", { name: "Decisão" })).toBeVisible();
    await semViolacoes(page, `/cadastro como gestão (${tema})`);
  });

  test(`a tela do operador, com o formulário dos defeitos, passa no axe, tema ${nome}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: tema });
    await entrarComoOperador(page);
    await semViolacoes(page, `/operador como operador (${tema})`);
  });
}

test("pelo teclado: o hub escolhe o estágio, salva e ouve o resultado", async ({ page }) => {
  await entrarComo(page, "hub", "R05");
  await page.goto("/acompanhamento");
  const formulario = page.getByRole("form", { name: /^Campos do hub em / }).first();
  const estagio = formulario.getByLabel("Estágio (hub)");

  // Do começo da página, o Tab chega ao primeiro campo editável sem passar por nada escondido.
  await page.locator("body").focus();
  let passos = 0;
  while (!(await estagio.evaluate((el) => el === document.activeElement)) && passos < 200) {
    await page.keyboard.press("Tab");
    passos += 1;
  }
  await expect(estagio).toBeFocused();
  const foco = await page.evaluate(
    () => getComputedStyle(document.activeElement as Element).boxShadow,
  );
  expect(foco, "o campo em foco mostra o anel de foco").not.toBe("none");

  await page.keyboard.press("ArrowDown");
  await expect(estagio).not.toHaveValue("");
  // Estágio, analista, observação e então o Salvar.
  for (let i = 0; i < 3; i += 1) await page.keyboard.press("Tab");
  await expect(formulario.getByRole("button", { name: "Salvar" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(formulario.getByRole("status")).toHaveText("Salvo.");
});
