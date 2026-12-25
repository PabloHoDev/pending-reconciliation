import { entrarComo, expect, test } from "./apoio.ts";

/**
 * O roteiro de 3 minutos (`docs/telas.md`, seção 4), um teste por passo, na ordem: o passo 4 vê o que o passo 3
 * editou. O banco é a semente 42 com 11 dias gravados, copiado de novo a cada rodada.
 */
test.describe.configure({ mode: "serial" });

/** O protocolo que as duas equipes marcam DEVOLVIDO no passo 3 e que os passos 4 e 5 procuram. */
let protocolo: string;

test("início: o problema, a arquitetura e os passos do roteiro levam às telas", async ({
  page,
  problemas,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Orvalia · Conciliação CRP");
  await expect(page.getByText(/Dia de negócio/).first()).toBeVisible();
  const roteiro = page.getByRole("region", { name: "Roteiro de 3 minutos" });
  await expect(roteiro.getByRole("listitem")).toHaveCount(5);
  await roteiro.getByRole("link", { name: "Abrir o painel" }).click();
  await expect(page).toHaveURL(/\/painel$/);
  expect(problemas).toEqual([]);
});

test("passo 1: o painel mostra o funil do dia e a anomalia leva à execução", async ({ page }) => {
  await page.goto("/painel");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Painel CRP");
  // O gráfico de controle é um canvas com rótulo; a lista ao lado é o caminho pelo teclado.
  await expect(page.getByRole("img", { name: /Gráfico de controle/ })).toBeVisible();
  const anomalias = page.getByRole("list", { name: "Anomalias marcadas" });
  const anomalia = anomalias.getByRole("link").filter({ hasText: "19/01/2026" }).first();
  await expect(anomalia).toBeVisible();
  await anomalia.click();
  await expect(page).toHaveURL(/\/execucoes\/[0-9a-f-]{36}/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("19/01/2026");
});

test("passo 2: simular com extrato filtrado é recusado pela trava, com o motivo", async ({
  page,
}) => {
  await page.goto("/execucoes/simular");
  await page.getByRole("radio", { name: /Extrato filtrado/ }).check();
  await page.getByRole("button", { name: "Simular", exact: true }).click();
  await expect(page).toHaveURL(/\/execucoes\/[0-9a-f-]{36}\?aba=resumo/, { timeout: 60_000 });
  await expect(page.getByText("Recusada", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "parece filtrado" })).toContainText(
    "abaixo do mínimo de 20000",
  );
});

test("passo 3: o hub R03 e a Central marcam DEVOLVIDO no mesmo protocolo", async ({ page }) => {
  await entrarComo(page, "hub", "R03");
  await page.goto("/acompanhamento");
  const primeira = page.getByRole("form", { name: /^Campos do hub em / }).first();
  protocolo = ((await primeira.getAttribute("aria-label")) ?? "").replace("Campos do hub em ", "");
  expect(protocolo).toMatch(/^RP-\d{4}-\d{7}$/);
  await primeira.getByLabel("Estágio (hub)").selectOption("DEVOLVIDO");
  await primeira.getByRole("button", { name: "Salvar" }).click();
  await expect(primeira.getByRole("status")).toHaveText("Salvo.");

  await entrarComo(page, "central");
  await page.goto("/acompanhamento?regiao=R03");
  const daCentral = page.getByRole("form", { name: `Campos da Central em ${protocolo}` });
  await daCentral.getByLabel("Estágio (Central)").selectOption("DEVOLVIDO");
  await daCentral.getByRole("button", { name: "Salvar" }).click();
  await expect(daCentral.getByRole("status")).toHaveText("Salvo.");
});

test("passo 4: Simular agora mostra o protocolo em Para devolução, sem gravar", async ({
  page,
}) => {
  await page.goto("/acompanhamento?regiao=R03");
  await page.getByRole("button", { name: "Simular agora" }).click();
  await expect(page).toHaveURL(/\/execucoes\/[0-9a-f-]{36}\?aba=devolucao/, { timeout: 60_000 });
  await expect(page.getByRole("link", { name: "Para devolução" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByRole("main").getByText(protocolo).first()).toBeVisible();

  // Simular não grava: o protocolo continua no acompanhamento.
  await page.goto("/acompanhamento?regiao=R03");
  await expect(page.getByRole("link", { name: protocolo })).toBeVisible();
});

test("passo 5: o protocolo mostra a linha do tempo e as duas alterações", async ({ page }) => {
  await page.goto(`/protocolos/${protocolo}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(protocolo);
  await expect(page.getByRole("list", { name: /Períodos do protocolo/ })).toBeVisible();
  const alteracoes = page.getByRole("table", {
    name: `Alterações de ${protocolo}, da mais recente para a mais antiga`,
  });
  const devolvidos = alteracoes.getByRole("row").filter({ hasText: "DEVOLVIDO" });
  await expect(devolvidos).toHaveCount(2);
  await expect(devolvidos.filter({ hasText: /hub/i })).toHaveCount(1);
  await expect(devolvidos.filter({ hasText: /Central/ })).toHaveCount(1);
});
