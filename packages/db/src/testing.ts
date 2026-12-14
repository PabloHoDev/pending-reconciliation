import { abrirPGlite, type ConexaoPGlite } from "./client.ts";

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
