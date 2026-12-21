// Só domínio e esquema: código puro, que qualquer pacote pode importar (inclusive a aplicação web).
// O cliente PGlite usa caminhos de disco e WASM, então fica em "@orvalia/db/client"; o driver do Postgres de verdade,
// que a aplicação web usa, fica em "@orvalia/db/postgres".
export type { BancoDaCrp, TransacaoDaCrp } from "./banco.ts";
export { ConexaoRecusada, decidirConexao, type Conexao } from "./ambiente.ts";
export * from "./schema/dominio.ts";
export * as schema from "./schema/index.ts";
export { normalizarNome } from "./nomes.ts";
