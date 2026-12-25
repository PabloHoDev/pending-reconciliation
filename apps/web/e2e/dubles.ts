/**
 * Os valores do dublê do GitHub (#179), num lugar só: o `playwright.config.ts` os passa à aplicação, o
 * `github-duble.ts` os confere e os testes do operador os usam. Valem só para os testes de ponta a ponta.
 */
export const PORTA_DO_GITHUB = 5435;
export const DUBLE_DO_GITHUB = `http://127.0.0.1:${PORTA_DO_GITHUB}`;

/** O OAuth App de mentira que o dublê aceita. */
export const CLIENTE_DO_OAUTH = "e2e-cliente";
export const SEGREDO_DO_OAUTH = "e2e-segredo-do-oauth";

/** A conta que a aplicação aceita como a do operador (`OPERATOR_GITHUB_ID`), e o dublê devolve por padrão. */
export const OPERADOR_DOS_TESTES = { id: 4242, login: "operador-dos-testes" } as const;
