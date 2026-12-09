import { abrirBanco, decidirConexao } from "../client.ts";

const conexao = decidirConexao(process.env);
const { fechar } = await abrirBanco();
await fechar();
console.log(
  conexao.tipo === "pglite"
    ? `Migrations aplicadas no PGlite em ${conexao.pasta ?? ".pglite/"}`
    : `Migrations aplicadas em ${conexao.ambiente} (${conexao.host})`,
);
