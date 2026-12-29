import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * A versão do projeto (#241): a raiz e os pacotes têm a mesma, e é ela que cada execução grava em
 * `audit.execucoes.versao_motor`. Entre uma release e outra, é a versão em preparo com `-dev` (CONTRIBUTING, fluxo
 * item 5); antes, os pacotes ficaram em `0.0.0` até a v0.5.0, e toda execução no ar dizia "Motor 0.0.0".
 */

const PACOTES = [
  "package.json",
  "packages/db/package.json",
  "packages/engine/package.json",
  "packages/synth/package.json",
  "apps/web/package.json",
];

const ler = (caminho: string) =>
  JSON.parse(readFileSync(new URL(`../${caminho}`, import.meta.url), "utf8")) as {
    version?: string;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };

const SEMVER = /^\d+\.\d+\.\d+(-dev)?$/;

describe("versão do projeto (#241)", () => {
  const versoes = PACOTES.map((p) => [p, ler(p).version] as const);

  it("a raiz e os pacotes têm a mesma versão, em SemVer, e nunca 0.0.0", () => {
    const [, raiz] = versoes[0]!;
    expect(raiz).toMatch(SEMVER);
    expect(raiz).not.toBe("0.0.0");
    for (const [pacote, versao] of versoes) expect(versao, pacote).toBe(raiz);
  });

  it("os pacotes do repositório dependem uns dos outros por *, para a versão subir sem mexer nas dependências", () => {
    for (const pacote of PACOTES) {
      const { dependencies = {}, devDependencies = {} } = ler(pacote);
      for (const [nome, versao] of Object.entries({ ...dependencies, ...devDependencies })) {
        if (nome.startsWith("@orvalia/")) expect(versao, `${pacote}: ${nome}`).toBe("*");
      }
    }
  });
});
