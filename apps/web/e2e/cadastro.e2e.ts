import { entrarComo, expect, test } from "./apoio.ts";

/**
 * O cadastro pela gestão da CRP (#132, RN-11, RN-13), no navegador (#179): a Server Action como `orv_cadastro`, o
 * cookie da persona e o `revalidatePath` que refaz a tela. O banco dos testes tem os avisos dos parecidos sem decisão
 * na última gravação (19/01), um por parecido desconhecido do mundo (#180); este arquivo decide dois, e os testes que
 * rodam depois os encontram decididos.
 */

const FILA = "Avisos de parceiro parecido para revisar";
/** `PARAMETROS_MUNDO.parecidosDesconhecidos` da semente 42: um aviso por nome na fila. */
const AVISOS = 5;

test("RN-13: o visitante vê o cadastro só para leitura, sem os botões da decisão", async ({
  page,
}) => {
  await page.goto("/cadastro");
  await expect(page.getByRole("note")).toContainText("só leitura");
  const fila = page.getByRole("table", { name: FILA });
  await expect(fila.getByRole("row")).toHaveCount(1 + AVISOS);
  await expect(fila.getByRole("columnheader", { name: "Decisão" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: / é de / })).toHaveCount(0);
});

test('RN-11/RN-13: a gestão decide um aviso como "é dele" e outro como "não é": os dois saem da fila, e o alias entra no cadastro e na trilha', async ({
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
  // O revalidatePath refaz a tela: o nome decidido sai da fila sem recarregar, e os outros ficam.
  await expect(fila.getByRole("row")).toHaveCount(AVISOS);
  await expect(fila.getByRole("row", { name: new RegExp(`^${nome}`) })).toHaveCount(0);

  const outras = fila.getByRole("row").nth(1).getByRole("cell");
  const outro = (await outras.nth(0).innerText()).trim();
  const deQuem = (await outras.nth(1).innerText()).replace(/\(fora da carteira\)/, "").trim();
  await fila.getByRole("button", { name: `${outro} não é de ${deQuem}` }).click();
  await expect(page.getByRole("status")).toHaveText(
    `${outro} entrou nos parceiros conhecidos de fora: o aviso não aparece mais (RN-11).`,
  );
  await expect(fila.getByRole("row")).toHaveCount(AVISOS - 1);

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

test("RN-11: depois das decisões, o visitante vê a fila sem os decididos e o alias, ainda sem poder decidir", async ({
  page,
}) => {
  await page.goto("/cadastro");
  await expect(page.getByRole("table", { name: FILA }).getByRole("row")).toHaveCount(
    1 + AVISOS - 2,
  );
  await page.goto("/cadastro?aba=aliases");
  await expect(
    page
      .getByRole("table", { name: "Grafias reconhecidas como de um parceiro da carteira" })
      .getByRole("row"),
  ).toHaveCount(2);
});
