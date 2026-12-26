import { describe, expect, it } from "vitest";
import { ConexaoRecusada, decidirConexao, type Ambiente } from "./ambiente.ts";

const SENHA = "s3nh4-secreta";
const URL_PREVIEW = `postgresql://orv_web:${SENHA}@ep-preview-123.sa-east-1.aws.neon.tech/orvalia?sslmode=require`;
const URL_PRODUCAO = `postgresql://orv_web:${SENHA}@ep-main-999.sa-east-1.aws.neon.tech/orvalia?sslmode=require`;
const HOST_PRODUCAO = "ep-main-999.sa-east-1.aws.neon.tech";

/** Falha com ConexaoRecusada e devolve a mensagem, para conferir que ela não vaza a senha. */
function recusa(env: Ambiente): string {
  try {
    decidirConexao(env);
  } catch (e) {
    expect(e).toBeInstanceOf(ConexaoRecusada);
    const mensagem = (e as Error).message;
    expect(mensagem).not.toContain(SENHA);
    return mensagem;
  }
  throw new Error("era esperada uma ConexaoRecusada");
}

describe("decidirConexao: sem DATABASE_URL", () => {
  it("usa o PGlite na pasta padrão", () => {
    expect(decidirConexao({})).toEqual({ tipo: "pglite", pasta: undefined });
  });

  it("usa o PGlite na pasta de PGLITE_DIR", () => {
    expect(decidirConexao({ PGLITE_DIR: "/tmp/orv" })).toEqual({
      tipo: "pglite",
      pasta: "/tmp/orv",
    });
  });

  it("trata variável vazia como ausente", () => {
    expect(decidirConexao({ DATABASE_URL: "  ", ORV_AMBIENTE: "" })).toEqual({
      tipo: "pglite",
      pasta: undefined,
    });
  });

  it("recusa produção caindo no banco local", () => {
    expect(recusa({ ORV_AMBIENTE: "producao", NODE_ENV: "production" })).toMatch(/banco local/);
  });
});

describe("decidirConexao: com DATABASE_URL", () => {
  it("aceita preview", () => {
    expect(
      decidirConexao({
        DATABASE_URL: URL_PREVIEW,
        ORV_AMBIENTE: "preview",
        ORV_HOST_PRODUCAO: HOST_PRODUCAO,
      }),
    ).toEqual({
      tipo: "postgres",
      url: URL_PREVIEW,
      ambiente: "preview",
      host: "ep-preview-123.sa-east-1.aws.neon.tech",
    });
  });

  it("aceita produção só com NODE_ENV=production", () => {
    const env = {
      DATABASE_URL: URL_PRODUCAO,
      ORV_AMBIENTE: "producao",
      ORV_HOST_PRODUCAO: HOST_PRODUCAO,
    };
    expect(decidirConexao({ ...env, NODE_ENV: "production" })).toMatchObject({
      tipo: "postgres",
      ambiente: "producao",
    });
    expect(recusa({ ...env, NODE_ENV: "development" })).toMatch(/nunca rodam em produção/);
    expect(recusa(env)).toMatch(/nunca rodam em produção/);
  });

  it("recusa URL sem ORV_HOST_PRODUCAO, mesmo de preview", () => {
    expect(recusa({ DATABASE_URL: URL_PREVIEW, ORV_AMBIENTE: "preview" })).toMatch(
      /sem ORV_HOST_PRODUCAO/,
    );
    expect(
      recusa({ DATABASE_URL: URL_PRODUCAO, ORV_AMBIENTE: "preview", ORV_HOST_PRODUCAO: " " }),
    ).toMatch(/sem ORV_HOST_PRODUCAO/);
  });

  it("recusa produção com URL que não é a de produção", () => {
    const mensagem = recusa({
      DATABASE_URL: URL_PREVIEW,
      ORV_AMBIENTE: "producao",
      ORV_HOST_PRODUCAO: HOST_PRODUCAO,
      NODE_ENV: "production",
    });
    expect(mensagem).toMatch(/não para o banco de produção/);
  });

  it("recusa URL sem ORV_AMBIENTE ou com um valor desconhecido", () => {
    expect(recusa({ DATABASE_URL: URL_PREVIEW })).toMatch(/sem ORV_AMBIENTE/);
    expect(recusa({ DATABASE_URL: URL_PREVIEW, ORV_AMBIENTE: "staging" })).toMatch(
      /sem ORV_AMBIENTE/,
    );
  });

  it("recusa a URL de produção rotulada como preview", () => {
    const mensagem = recusa({
      DATABASE_URL: URL_PRODUCAO,
      ORV_AMBIENTE: "preview",
      ORV_HOST_PRODUCAO: HOST_PRODUCAO.toUpperCase(),
    });
    expect(mensagem).toMatch(/aponta para o banco de produção/);
  });

  it("recusa qualquer URL durante os testes, mesmo de preview", () => {
    expect(
      recusa({ DATABASE_URL: URL_PREVIEW, ORV_AMBIENTE: "preview", NODE_ENV: "test" }),
    ).toMatch(/Testes rodam só no PGlite/);
  });

  it("recusa URL inválida sem repetir o texto dela", () => {
    const invalida = `isto não é url ${SENHA}`;
    expect(
      recusa({ DATABASE_URL: invalida, ORV_AMBIENTE: "preview", ORV_HOST_PRODUCAO: HOST_PRODUCAO }),
    ).toBe("DATABASE_URL não é uma URL válida.");
  });

  it.each([
    ["sem sslmode", URL_PREVIEW.replace("?sslmode=require", "")],
    ["com sslmode=prefer", URL_PREVIEW.replace("require", "prefer")],
    ["com sslmode=disable", URL_PREVIEW.replace("require", "disable")],
  ])("recusa a URL fora da máquina %s: a senha iria sem TLS (#142)", (_caso, url) => {
    expect(
      recusa({ DATABASE_URL: url, ORV_AMBIENTE: "preview", ORV_HOST_PRODUCAO: HOST_PRODUCAO }),
    ).toMatch(/exige TLS/);
  });

  it("o host com o pooler da Neon é o mesmo banco: preview com a URL do pooler da produção é recusado", () => {
    const comPooler = URL_PRODUCAO.replace("ep-main-999.", "ep-main-999-pooler.");
    expect(
      recusa({
        DATABASE_URL: comPooler,
        ORV_AMBIENTE: "preview",
        ORV_HOST_PRODUCAO: HOST_PRODUCAO,
      }),
    ).toMatch(/aponta para o banco de produção/);
    expect(
      decidirConexao({
        DATABASE_URL: URL_PRODUCAO,
        ORV_AMBIENTE: "producao",
        ORV_HOST_PRODUCAO: HOST_PRODUCAO.replace("ep-main-999.", "ep-main-999-pooler."),
        NODE_ENV: "production",
      }),
    ).toMatchObject({ ambiente: "producao" });
  });

  it.each(["verify-ca", "verify-full"])("aceita sslmode=%s", (modo) => {
    const url = URL_PRODUCAO.replace("require", modo);
    expect(
      decidirConexao({
        DATABASE_URL: url,
        ORV_AMBIENTE: "producao",
        ORV_HOST_PRODUCAO: HOST_PRODUCAO,
        NODE_ENV: "production",
      }),
    ).toMatchObject({ tipo: "postgres", ambiente: "producao" });
  });
});

describe("decidirConexao: ORV_AMBIENTE=local (npm run db:servir)", () => {
  const URL_LOCAL = `postgresql://postgres:${SENHA}@127.0.0.1:5433/postgres`;

  it.each(["127.0.0.1", "localhost", "[::1]"])("aceita o host de loopback %s", (host) => {
    const url = URL_LOCAL.replace("127.0.0.1", host);
    expect(decidirConexao({ DATABASE_URL: url, ORV_AMBIENTE: "local" })).toEqual({
      tipo: "postgres",
      url,
      ambiente: "local",
      host: host.toLowerCase(),
    });
  });

  it("dispensa ORV_HOST_PRODUCAO, porque o loopback nunca é o banco do ar", () => {
    expect(decidirConexao({ DATABASE_URL: URL_LOCAL, ORV_AMBIENTE: "local" }).tipo).toBe(
      "postgres",
    );
  });

  it("recusa um host de fora da máquina, inclusive o de produção", () => {
    for (const url of [URL_PREVIEW, URL_PRODUCAO]) {
      expect(
        recusa({ DATABASE_URL: url, ORV_AMBIENTE: "local", ORV_HOST_PRODUCAO: HOST_PRODUCAO }),
      ).toMatch(/só aceita um banco da própria máquina/);
    }
  });

  it("recusa a URL local durante os testes", () => {
    expect(recusa({ DATABASE_URL: URL_LOCAL, ORV_AMBIENTE: "local", NODE_ENV: "test" })).toMatch(
      /Testes rodam só no PGlite/,
    );
  });
});
