/**
 * Põe a URL direta do dono de um branch da Neon no `DATABASE_URL` dos passos seguintes do workflow, para as
 * migrations no ar (ADR-0017):
 *
 *   NEON_API_KEY=... NEON_PROJECT_ID=... NEON_BRANCH=seed node scripts/url-do-dono.ts
 *
 * `NEON_ESPERA_S` diz quanto esperar o branch aparecer (o do preview nasce no deploy da Vercel); `NEON_BANCO` e
 * `NEON_DONO` trocam o banco e o papel (padrão `neondb` e `neondb_owner`).
 *
 * A URL leva a senha: vira máscara do log antes de tudo e vai só para o arquivo de `GITHUB_ENV`, nunca para a saída.
 * Fora do GitHub Actions, sem esse arquivo, o comando recusa. Saída: 0 com a URL no ambiente, 2 recusado, 1 erro.
 */
import { appendFileSync } from "node:fs";
import { UrlRecusada, urlDoDono } from "./neon.ts";

const arquivoDoAmbiente = process.env["GITHUB_ENV"];
if (!arquivoDoAmbiente) {
  console.log(
    "::error::Sem GITHUB_ENV: este comando só roda no GitHub Actions, para a URL não sair na tela.",
  );
  process.exit(2);
}

const espera = Number(process.env["NEON_ESPERA_S"] ?? "0");
try {
  const { ramo, url } = await urlDoDono({
    projeto: process.env["NEON_PROJECT_ID"]?.trim() ?? "",
    chave: process.env["NEON_API_KEY"] ?? "",
    branch: process.env["NEON_BRANCH"]?.trim() ?? "",
    banco: process.env["NEON_BANCO"]?.trim() || "neondb",
    papel: process.env["NEON_DONO"]?.trim() || "neondb_owner",
    limiteMs: Number.isFinite(espera) && espera > 0 ? Math.min(espera, 1800) * 1000 : 0,
  });
  // Uma linha só no GITHUB_ENV: quebra de linha na URL criaria outra variável.
  if (/[\r\n]/.test(url)) throw new UrlRecusada("A URL da Neon veio com quebra de linha.");
  let senha: string;
  let host: string;
  try {
    ({ password: senha, hostname: host } = new URL(url));
  } catch {
    // O erro do `new URL` carrega a URL inteira: não pode subir sem tratamento.
    throw new UrlRecusada("A URL da Neon veio fora do formato.");
  }
  let decodificada = senha;
  try {
    decodificada = decodeURIComponent(senha);
  } catch {
    // Senha com `%` solto: a máscara fica com a forma da URL.
  }
  // O host também vira máscara, como nos outros workflows do banco: as mensagens de conexão o citam.
  for (const segredo of new Set([url, senha, decodificada, host])) {
    if (segredo !== "") console.log(`::add-mask::${segredo}`);
  }
  appendFileSync(arquivoDoAmbiente, `DATABASE_URL=${url}\n`);
  console.log(`DATABASE_URL do dono do branch ${ramo.name} pronta para o próximo passo.`);
} catch (e) {
  if (!(e instanceof UrlRecusada)) throw e;
  console.log(`::error::${e.message}`);
  process.exitCode = 2;
}
