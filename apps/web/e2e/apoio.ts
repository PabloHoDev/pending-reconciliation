import { expect, test as base, type Page } from "@playwright/test";
import { DUBLE_DO_GITHUB, OPERADOR_DOS_TESTES } from "./dubles.ts";

/**
 * O que todo teste de ponta a ponta confere em toda página (#136): nenhuma violação da CSP (ADR-0004, item 6), nenhum
 * erro no console e nenhum erro de JavaScript. O ouvinte de `securitypolicyviolation` entra antes de qualquer script
 * da página.
 */
export const test = base.extend<{ problemas: string[] }>({
  problemas: [
    async ({ page }, usar) => {
      const problemas: string[] = [];
      await page.addInitScript(() => {
        document.addEventListener("securitypolicyviolation", (e) => {
          console.error(`CSP violada: ${e.violatedDirective} ${e.blockedURI}`);
        });
      });
      page.on("console", (m) => {
        if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) {
          problemas.push(`${page.url()}: ${m.text()}`);
        }
      });
      // A resposta com erro diz qual URL falhou; a linha do console só diz que algo falhou.
      page.on("response", (r) => {
        if (r.status() >= 400) problemas.push(`${r.status()} em ${r.url()}`);
      });
      page.on("pageerror", (e) => problemas.push(`${page.url()}: ${e.message}`));
      await usar(problemas);
      expect(problemas, "violação de CSP ou erro no console").toEqual([]);
    },
    // Vale para todo teste, mesmo o que não pede `problemas`.
    { auto: true },
  ],
});

export { expect };

/** Entra como uma persona pela tela `/entrar`. */
export async function entrarComo(
  page: Page,
  persona: "hub" | "central" | "gestao",
  regiao = "R03",
) {
  await page.goto("/entrar");
  const nomes = {
    hub: /Analista do hub/,
    central: /Analista da Central/,
    gestao: /Gestão da CRP/,
  } as const;
  await page.getByRole("radio", { name: nomes[persona] }).check();
  if (persona === "hub") await page.getByLabel("Região do hub").selectOption(regiao);
  await page.getByRole("main").getByRole("button", { name: "Entrar", exact: true }).click();
  await page.waitForURL("/");
}

/** A conta que o dublê do GitHub devolve no próximo login (#179). */
export async function escolherContaDoGithub(page: Page, conta: { id: number; login: string }) {
  const resposta = await page.request.post(`${DUBLE_DO_GITHUB}/dubles/conta`, { data: conta });
  expect(resposta.ok()).toBe(true);
}

/** Entra como operador pelo botão da tela, com o login do GitHub servido pelo dublê. */
export async function entrarComoOperador(page: Page) {
  await escolherContaDoGithub(page, OPERADOR_DOS_TESTES);
  await page.goto("/operador");
  await page.getByRole("link", { name: "Entrar com GitHub" }).click();
  await page.waitForURL("/operador");
  await expect(page.getByRole("heading", { name: "Defeitos programados do ERP" })).toBeVisible();
}
