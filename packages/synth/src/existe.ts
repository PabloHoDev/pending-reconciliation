/** Devolve o valor ou falha dizendo o que faltou: um `undefined` aqui é bug do gerador, não dado. */
export function existe<T>(valor: T | undefined, oQue: string): T {
  if (valor === undefined) throw new Error(`Bug no gerador: ${oQue} não existe`);
  return valor;
}
