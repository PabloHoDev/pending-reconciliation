import { decidirConexao, migrarBanco } from "../client.ts";

const conexao = decidirConexao(process.env);
await migrarBanco();
console.log(
  conexao.tipo === "pglite"
    ? `Migrations aplicadas no PGlite em ${conexao.pasta ?? ".pglite/"}`
    : `Migrations aplicadas em ${conexao.ambiente} (${conexao.host})`,
);
