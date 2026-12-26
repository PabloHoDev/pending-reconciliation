import { randomBytes } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import pg from "pg";
import type { Ambiente } from "./ambiente.ts";
import { abrirPGlite, CONEXOES_DO_SERVIDOR_LOCAL, type ConexaoPGlite } from "./client.ts";

/** Banco novo, em memória e já migrado, para cada suíte de teste. */
export function criarBancoDeTeste(): Promise<ConexaoPGlite> {
  return abrirPGlite();
}

/**
 * Subir o PGlite e migrar leva de 1 a 3 s, mas com a máquina ocupada (outros processos de teste, pouca memória
 * livre) já passou de 30 s sem nada travado (#54). Use em hooks e testes que abrem banco: o limite só pega o que
 * travou de verdade.
 */
export const TIMEOUT_BANCO_MS = 120_000;

/**
 * O dono dos bancos de teste no Postgres de fora: login sem superusuário, com CREATEROLE e CREATEDB, como o dono do
 * banco na Neon (#159). A senha é a do próprio nome: o servidor é o do job do CI, que nasce e morre com ele.
 */
export const DONO_DE_TESTE = "orv_dono_de_teste";

export interface PostgresDeTeste {
  /** O ambiente para `abrirBanco`/`migrarBanco`: a URL do banco e `ORV_AMBIENTE=local`. */
  env: Ambiente;
  /** `true` quando é o Postgres de fora (`ORV_TESTE_POSTGRES_URL`), e não o PGlite servido. */
  deFora: boolean;
  parar: () => Promise<void>;
}

/**
 * Um Postgres vazio, sem migrations, para testar o caminho do driver `pg` (ADR-0002). Com `ORV_TESTE_POSTGRES_URL`
 * (o serviço Postgres do CI, numa porta da própria máquina), é ele; sem, um PGlite em memória servido pelo
 * protocolo do Postgres numa porta livre, como o `npm run db:servir`.
 *
 * O ambiente devolvido não tem `NODE_ENV`, de propósito: `decidirConexao` recusa URL durante os testes, para nenhum
 * teste alcançar um banco por engano; aqui o banco é descartável e foi escolhido pelo próprio teste.
 */
export async function criarPostgresDeTeste(): Promise<PostgresDeTeste> {
  const deFora = process.env["ORV_TESTE_POSTGRES_URL"]?.trim();
  if (deFora) {
    // Um banco novo por chamada, para os arquivos de teste não dividirem a CRP; os papéis são do servidor inteiro.
    // O dono do banco não é superusuário, como na Neon (#159): é ele quem migra e quem os testes usam.
    const nome = `orv_teste_${randomBytes(6).toString("hex")}`;
    const admin = new pg.Client({ connectionString: deFora });
    await admin.connect();
    await admin.query(`
      do $$ begin
        if not exists (select 1 from pg_roles where rolname = '${DONO_DE_TESTE}') then
          create role ${DONO_DE_TESTE} login password '${DONO_DE_TESTE}' createrole createdb bypassrls;
        end if;
      end $$`);
    await admin.query(`create database ${nome} owner ${DONO_DE_TESTE}`);
    await admin.end();
    const url = new URL(deFora);
    url.pathname = `/${nome}`;
    url.username = DONO_DE_TESTE;
    url.password = DONO_DE_TESTE;
    return {
      env: { DATABASE_URL: url.toString(), ORV_AMBIENTE: "local" },
      deFora: true,
      parar: async () => {
        const fim = new pg.Client({ connectionString: deFora });
        await fim.connect();
        await fim.query(`drop database if exists ${nome} with (force)`);
        await fim.end();
      },
    };
  }
  const pglite = new PGlite();
  const servidor = new PGLiteSocketServer({
    db: pglite,
    host: "127.0.0.1",
    port: 0,
    maxConnections: CONEXOES_DO_SERVIDOR_LOCAL,
  });
  await servidor.start();
  return {
    env: {
      DATABASE_URL: `postgresql://postgres@${servidor.getServerConn()}/postgres`,
      ORV_AMBIENTE: "local",
    },
    deFora: false,
    parar: async () => {
      await servidor.stop();
      await pglite.close();
    },
  };
}
