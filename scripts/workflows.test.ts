import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * As regras dos workflows que tocam o banco no ar (#142, ADR-0017), conferidas no texto de cada arquivo: um job com
 * segredo da Neon instala as dependências sem os scripts de instalação, só recebe o segredo depois disso, roda num
 * environment e só na `main` (ou, no preview, só em PR do próprio repositório).
 */

const PASTA = new URL("../.github/workflows/", import.meta.url);

interface Job {
  arquivo: string;
  nome: string;
  linhas: string[];
}

/** Os jobs de um workflow: cada chave com dois espaços de recuo debaixo de `jobs:`. */
function jobsDe(arquivo: string): Job[] {
  const linhas = readFileSync(new URL(arquivo, PASTA), "utf8").split(/\r?\n/);
  const inicio = linhas.indexOf("jobs:");
  if (inicio < 0) return [];
  const jobs: Job[] = [];
  for (const linha of linhas.slice(inicio + 1)) {
    const novo = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(linha);
    if (novo?.[1] !== undefined) jobs.push({ arquivo, nome: novo[1], linhas: [] });
    else jobs.at(-1)?.linhas.push(linha);
  }
  return jobs;
}

const JOBS_COM_A_NEON = readdirSync(PASTA)
  .filter((a) => a.endsWith(".yml"))
  .flatMap(jobsDe)
  .filter((j) => j.linhas.some((l) => l.includes("secrets.NEON_")));

const rotulo = (j: Job) => `${j.arquivo}: ${j.nome}`;

describe("workflows com os segredos da Neon (#142, ADR-0017)", () => {
  it("existem: o agendamento, a restauração, o seed e as migrations", () => {
    expect(new Set(JOBS_COM_A_NEON.map((j) => j.arquivo))).toEqual(
      new Set([
        "agendamento.yml",
        "restauracao.yml",
        "seed-neon.yml",
        "migrations.yml",
        "migrations-preview.yml",
      ]),
    );
  });

  it.each(JOBS_COM_A_NEON.map((j) => [rotulo(j), j] as const))(
    "%s: instala sem os scripts das dependências, e o segredo só chega depois",
    (_rotulo, job) => {
      const instala = (l: string) =>
        !l.trimStart().startsWith("#") && /\bnpm (ci|install)\b/.test(l);
      for (const l of job.linhas.filter(instala)) expect(l).toMatch(/npm ci --ignore-scripts\s*$/);
      const primeiroSegredo = job.linhas.findIndex((l) => l.includes("secrets.NEON_"));
      const ultimaInstalacao = job.linhas.findLastIndex(instala);
      expect(primeiroSegredo).toBeGreaterThan(ultimaInstalacao);
    },
  );

  it.each(JOBS_COM_A_NEON.map((j) => [rotulo(j), j] as const))(
    "%s: roda num environment, só na main ou em PR do próprio repositório",
    (_rotulo, job) => {
      expect(job.linhas.some((l) => /^ {4}environment: [a-z]+\s*$/.test(l))).toBe(true);
      const condicao = job.linhas.join("\n");
      expect(
        condicao.includes("github.ref == 'refs/heads/main'") ||
          condicao.includes("github.event.pull_request.head.repo.full_name == github.repository"),
      ).toBe(true);
    },
  );
});

describe("agendamento: operador simulado (#249)", () => {
  const texto = readFileSync(new URL("agendamento.yml", PASTA), "utf8");

  it("só age com a variável do repositório ligada", () => {
    expect(texto).toContain("OPERADOR_SIMULADO: ${{ vars.ORV_OPERADOR_SIMULADO == 'true' }}");
  });

  it("só no código 4 e sem a confirmação de quem disparou", () => {
    expect(texto).toContain(
      'if [ "$codigo" = 4 ] && [ -z "$CONFIRMACAO" ] && [ "$OPERADOR_SIMULADO" = true ]; then',
    );
  });

  it("a confirmação vem do gerador e só é usada quando ele a devolve", () => {
    expect(texto).toContain(
      'simulada=$(node packages/synth/src/scripts/synth.ts --confirmacao-simulada --date "$dia")',
    );
    expect(texto).toContain('if [ -n "$simulada" ]; then');
    const synth = readFileSync(
      new URL("../packages/synth/src/scripts/synth.ts", import.meta.url),
      "utf8",
    );
    expect(synth).toContain('"confirmacao-simulada": { type: "boolean"');
  });
});
