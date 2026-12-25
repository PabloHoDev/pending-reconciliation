import { entrarComo, expect, test } from "./apoio.ts";

/**
 * O cadastro pela gestão da CRP (#132, RN-11, RN-13), no navegador (#179): a Server Action como `orv_cadastro`, o
 * cookie da persona e o `revalidatePath` que refaz a tela. O banco dos testes tem um aviso de parecido sem decisão na
 * última gravação (19/01); este arquivo o decide, e os que rodam depois o encontram decidido.
 */

const FILA = "Avisos de parceiro parecido para revisar";

test("RN-13: o visitante vê o cadastro só para leitura, sem os botões da decisão", async ({
  page,
}) => {
  await page.goto("/cadastro");
  await expect(page.getByRole("note")).toContainText("só leitura");
  const fila = page.getByRole("table", { name: FILA });
  await expect(fila.getByRole("row")).toHaveCount(2);
  await expect(fila.getByRole("columnheader", { name: "Decisão" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: / é de / })).toHaveCount(0);
});

test('RN-11/RN-13: a gestão decide o aviso como "é dele": a fila esvazia e o alias entra no cadastro e na trilha', async ({
  page,
}) => {
  await entrarComo(page, "gestao");
  await page.goto("/cadastro");
  await expect(page.getByRole("note")).toContainText("Você é a gestão da CRP");

  const fila = page.getByRole("table", { name: FILA });
  const celulas = fila.getByRole("row").nth(1).getByRole("cell");
  const nome = (await celulas.nth(0).innerText()).trim();
  const parceiro = (await celulas.nth(1).innerText()).replace(/\(fora da carteira\)/, "").trim();
  await fila.getByRole("button", { name: `${nome} é de ${parceiro}` }).click();

  await expect(page.getByRole("status")).toHaveText(
    `${nome} agora é alias de ${parceiro}: as linhas dessa grafia nascem na próxima gravação.`,
  );
  // O revalidatePath refaz a tela: a fila esvazia sem recarregar.
  await expect(fila.getByText("Nenhum aviso para revisar.")).toBeVisible();

  await page.getByRole("link", { name: "Carteira" }).click();
  const carteira = page.getByRole("table", { name: "Parceiros da carteira" });
  await expect(carteira.getByRole("row", { name: new RegExp(parceiro) })).toContainText(
    `Também: ${nome}`,
  );

  await page.getByRole("link", { name: "Aliases" }).click();
  const aliases = page.getByRole("table", {
    name: "Grafias reconhecidas como de um parceiro da carteira",
  });
  const alias = aliases.getByRole("row", { name: new RegExp(nome) });
  await expect(alias).toContainText(parceiro);
  await expect(alias).toContainText("persona Gestão da CRP");

  await page.getByRole("link", { name: "Trilha do cadastro" }).click();
  await expect(
    page
      .getByRole("main")
      .getByText(/persona Gestão da CRP, IP com hash/)
      .first(),
  ).toBeVisible();
});

test("RN-11: depois da decisão, o visitante vê a fila vazia e o alias, ainda sem poder decidir", async ({
  page,
}) => {
  await page.goto("/cadastro");
  await expect(
    page.getByRole("table", { name: FILA }).getByText("Nenhum aviso para revisar."),
  ).toBeVisible();
  await page.goto("/cadastro?aba=aliases");
  await expect(
    page
      .getByRole("table", { name: "Grafias reconhecidas como de um parceiro da carteira" })
      .getByRole("row"),
  ).toHaveCount(2);
});
