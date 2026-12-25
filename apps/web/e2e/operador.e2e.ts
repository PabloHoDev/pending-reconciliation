import { entrarComoOperador, escolherContaDoGithub, expect, test } from "./apoio.ts";
import { OPERADOR_DOS_TESTES } from "./dubles.ts";

/**
 * O operador no navegador (#133, #179), com o login do GitHub servido pelo dublê (`github-duble.ts`): o `state`, o
 * PKCE e o ID numérico conferidos de ponta a ponta, sem chamar o GitHub de verdade. Os defeitos programados rodam
 * como `orv_operador`; gravar, avançar e restaurar ficam de fora, porque disparam os workflows.
 */

test("ADR-0014: outra conta do GitHub, mesmo com o login do operador, continua visitante", async ({
  page,
}) => {
  await escolherContaDoGithub(page, { id: 777, login: OPERADOR_DOS_TESTES.login });
  try {
    await page.goto("/operador");
    await page.getByRole("link", { name: "Entrar com GitHub" }).click();
    await page.waitForURL("/operador?resultado=visitante");
    await expect(page.getByRole("main").getByRole("alert")).toContainText("não é a do operador");
    await expect(page.getByRole("heading", { name: "Defeitos programados do ERP" })).toHaveCount(0);
    // Nenhum cookie de operador: a tela continua a do visitante depois de recarregar.
    await page.goto("/operador");
    await expect(page.getByRole("link", { name: "Entrar com GitHub" })).toBeVisible();
  } finally {
    await escolherContaDoGithub(page, OPERADOR_DOS_TESTES);
  }
});

test("a volta do GitHub sem o login começado aqui é recusada", async ({ page }) => {
  await page.goto("/operador/retorno?code=qualquer&state=qualquer");
  await page.waitForURL("/operador?resultado=estado");
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "O login expirou ou não começou aqui",
  );
});

test("o operador entra pelo GitHub, programa e remove um defeito do ERP e sai", async ({
  page,
}) => {
  await entrarComoOperador(page);
  await expect(page.getByText(OPERADOR_DOS_TESTES.login, { exact: true })).toBeVisible();
  // O ERP do banco dos testes está em 19/01/2026; o defeito vai para um dia útil depois dele.
  await expect(page.getByText("Dia atual do ERP:")).toContainText("19/01/2026");

  await page.getByLabel("Dia útil").fill("2026-01-21");
  await page.getByRole("combobox", { name: "Defeito" }).selectOption({ label: "Extrato velho" });
  await page.getByRole("button", { name: "Programar" }).click();
  await expect(page.getByRole("status")).toHaveText("Extrato velho programado.");
  const programado = page.getByRole("listitem").filter({ hasText: "21/01/2026 · Extrato velho" });
  await expect(programado).toBeVisible();

  // O mesmo dia de novo é recusado, com o motivo.
  await page.getByLabel("Dia útil").fill("2026-01-21");
  await page.getByRole("button", { name: "Programar" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "Esse dia já tem um defeito programado. Remova-o antes.",
  );

  await programado.getByRole("button", { name: "Remover" }).click();
  await expect(programado).toHaveCount(0);

  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page.getByRole("link", { name: "Entrar com GitHub" })).toBeVisible();
});
