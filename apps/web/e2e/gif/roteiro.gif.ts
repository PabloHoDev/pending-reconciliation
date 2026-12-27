import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { entrarComo } from "../apoio.ts";

/**
 * O roteiro de 3 minutos (`docs/telas.md`, seção 4) gravado para o GIF do README: os mesmos passos do
 * `roteiro.e2e.ts`, com uma legenda por passo e o destaque do que vai ser clicado. Não roda no CI; quem confere o
 * roteiro é o E2E.
 */

const PAUSA = 1400;

/** Onde os quadros ficam para o `scripts/gif-do-roteiro.ts`: um JPEG por quadro e a lista com a duração de cada. */
export const PASTA_DOS_QUADROS = join(import.meta.dirname, "../../test-results/gif/quadros");

/**
 * Grava a tela pelo Chromium (CDP `Page.startScreencast`): ele manda um quadro a cada mudança, com o instante dele, e a
 * duração de cada quadro é o tempo até o seguinte. Devolve a função que para e escreve a lista do `ffmpeg`.
 */
async function gravarTela(page: Page): Promise<() => Promise<void>> {
  mkdirSync(PASTA_DOS_QUADROS, { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  const quadros: { arquivo: string; instante: number }[] = [];
  cdp.on("Page.screencastFrame", (q) => {
    const arquivo = `${String(quadros.length).padStart(5, "0")}.jpg`;
    writeFileSync(join(PASTA_DOS_QUADROS, arquivo), Buffer.from(q.data, "base64"));
    quadros.push({ arquivo, instante: q.metadata.timestamp ?? Date.now() / 1000 });
    void cdp.send("Page.screencastFrameAck", { sessionId: q.sessionId });
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 90, everyNthFrame: 1 });
  return async () => {
    await cdp.send("Page.stopScreencast");
    const fim = Date.now() / 1000;
    const linhas = quadros.flatMap((q, i) => {
      const proximo = quadros[i + 1]?.instante ?? fim;
      return [`file '${q.arquivo}'`, `duration ${Math.max(proximo - q.instante, 0.04).toFixed(3)}`];
    });
    // O concat do ffmpeg ignora a duração do último quadro sem repeti-lo no fim.
    const ultimo = quadros.at(-1);
    if (ultimo) linhas.push(`file '${ultimo.arquivo}'`);
    writeFileSync(join(PASTA_DOS_QUADROS, "quadros.txt"), `${linhas.join("\n")}\n`);
  };
}

/** A legenda no rodapé da tela. Pelo CSSOM, que a CSP permite, e não por atributo `style`. */
async function legenda(page: Page, texto: string) {
  await page.evaluate((t) => {
    let caixa = document.getElementById("legenda-do-gif");
    if (!caixa) {
      caixa = document.createElement("div");
      caixa.id = "legenda-do-gif";
      Object.assign(caixa.style, {
        position: "fixed",
        left: "50%",
        bottom: "24px",
        transform: "translateX(-50%)",
        zIndex: "2147483647",
        maxWidth: "1100px",
        padding: "12px 20px",
        borderRadius: "10px",
        background: "rgba(15, 23, 42, 0.92)",
        color: "#f8fafc",
        font: "600 20px/1.35 system-ui, sans-serif",
        boxShadow: "0 8px 24px rgba(0, 0, 0, 0.35)",
        pointerEvents: "none",
      });
      document.body.append(caixa);
    }
    caixa.textContent = t;
  }, texto);
}

/** Navega e repõe a legenda, que some a cada página nova. */
async function abrir(page: Page, caminho: string, texto: string) {
  await page.goto(caminho);
  await page.waitForLoadState("networkidle");
  await legenda(page, texto);
  await page.waitForTimeout(PAUSA);
}

/** Rola até o elemento, contorna-o e espera, para quem assiste ver o que vai mudar. */
async function destacar(alvo: Locator, pausa = PAUSA) {
  await alvo.scrollIntoViewIfNeeded();
  await alvo.evaluate((el) => {
    Object.assign((el as HTMLElement).style, {
      outline: "4px solid #f59e0b",
      outlineOffset: "3px",
      borderRadius: "6px",
    });
  });
  await alvo.page().waitForTimeout(pausa);
}

test("roteiro de 3 minutos, para o GIF", async ({ page }) => {
  const parar = await gravarTela(page);
  await abrir(
    page,
    "/",
    "Orvalia · Conciliação CRP: 40 mil repasses por dia, dados 100 % sintéticos",
  );
  await page.mouse.wheel(0, 500);
  await page.waitForTimeout(PAUSA);

  // 1. Painel e a anomalia.
  await abrir(page, "/painel", "1/5 · Painel: o funil do dia e o gráfico de controle do volume");
  const anomalia = page
    .getByRole("list", { name: "Anomalias marcadas" })
    .getByRole("link")
    .filter({ hasText: "19/01/2026" })
    .first();
  await legenda(page, "1/5 · O motor marcou o pico de novos de 19/01 como anomalia");
  await destacar(anomalia);
  await anomalia.click();
  await page.waitForURL(/\/execucoes\/[0-9a-f-]{36}/);
  await legenda(page, "1/5 · A anomalia leva à execução do dia, com a conferência");
  await page.waitForTimeout(PAUSA * 1.5);

  // 2. Simular com extrato filtrado.
  await abrir(page, "/execucoes/simular", "2/5 · Simular o dia com um defeito injetado no ERP");
  const filtrado = page.getByRole("radio", { name: /Extrato filtrado/ });
  await destacar(page.locator("label").filter({ has: filtrado }));
  await filtrado.check();
  await page.getByRole("button", { name: "Simular", exact: true }).click();
  await page.waitForURL(/\/execucoes\/[0-9a-f-]{36}\?aba=resumo/, { timeout: 60_000 });
  const motivo = page.getByRole("status").filter({ hasText: "parece filtrado" });
  await expect(motivo).toBeVisible();
  await legenda(page, "2/5 · A trava recusa o extrato filtrado e diz por quê");
  await destacar(motivo, PAUSA * 2);

  // 3. Hub R03 e Central marcam DEVOLVIDO.
  await entrarComo(page, "hub", "R03");
  await abrir(
    page,
    "/acompanhamento",
    "3/5 · Como analista do hub R03: marcar um protocolo DEVOLVIDO",
  );
  const doHub = page.getByRole("form", { name: /^Campos do hub em / }).first();
  const protocolo = ((await doHub.getAttribute("aria-label")) ?? "").replace(
    "Campos do hub em ",
    "",
  );
  await destacar(doHub);
  await doHub.getByLabel("Estágio (hub)").selectOption("DEVOLVIDO");
  await page.waitForTimeout(PAUSA / 2);
  await doHub.getByRole("button", { name: "Salvar" }).click();
  await expect(doHub.getByRole("status")).toHaveText("Salvo.");
  await page.waitForTimeout(PAUSA);

  await entrarComo(page, "central");
  await abrir(
    page,
    "/acompanhamento?regiao=R03",
    `3/5 · Agora a Central marca DEVOLVIDO em ${protocolo}`,
  );
  const daCentral = page.getByRole("form", { name: `Campos da Central em ${protocolo}` });
  await destacar(daCentral);
  await daCentral.getByLabel("Estágio (Central)").selectOption("DEVOLVIDO");
  await page.waitForTimeout(PAUSA / 2);
  await daCentral.getByRole("button", { name: "Salvar" }).click();
  await expect(daCentral.getByRole("status")).toHaveText("Salvo.");
  await page.waitForTimeout(PAUSA);

  // 4. Simular agora.
  const simularAgora = page.getByRole("button", { name: "Simular agora" });
  await legenda(page, "4/5 · “Simular agora” roda o motor sobre as edições, sem gravar o dia");
  await destacar(simularAgora);
  await simularAgora.click();
  await page.waitForURL(/\/execucoes\/[0-9a-f-]{36}\?aba=devolucao/, { timeout: 60_000 });
  await legenda(
    page,
    `4/5 · ${protocolo} aparece em “Para devolução” (RN-07: DEVOLVIDO nas duas equipes)`,
  );
  await destacar(page.getByRole("main").getByText(protocolo).first(), PAUSA * 2);

  // 5. Protocolo, linha do tempo e trilha.
  await abrir(
    page,
    `/protocolos/${protocolo}`,
    "5/5 · O protocolo: a linha do tempo das fases (SCD2)",
  );
  await destacar(page.getByRole("list", { name: /Períodos do protocolo/ }));
  const alteracoes = page.getByRole("table", { name: /^Alterações de / });
  await legenda(page, "5/5 · …e a trilha de auditoria com as duas alterações, de quem e quando");
  await destacar(alteracoes, PAUSA * 2.5);
  await parar();
});
