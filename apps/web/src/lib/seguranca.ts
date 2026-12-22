/**
 * Os cabeçalhos HTTP de segurança da aplicação (ADR-0004, item 6). Funções puras: o `proxy.ts` monta a CSP com o
 * nonce de cada requisição, e o `next.config.ts` aplica os cabeçalhos fixos a toda resposta, inclusive aos arquivos
 * estáticos. O HSTS fica com a plataforma de hospedagem, que já serve só HTTPS.
 */

/** Onde o GitHub serve os avatares, para a foto do operador (#133). */
export const AVATARES_DO_GITHUB = "https://avatars.githubusercontent.com";

/** O login do operador posta para o GitHub (#133). */
export const LOGIN_DO_GITHUB = "https://github.com";

/**
 * A `Content-Security-Policy` de uma requisição.
 *
 * - Script só da própria origem com o nonce da requisição; `'strict-dynamic'` deixa os scripts que esses carregam
 *   (os pedaços do Next) rodarem sem lista de arquivos. Em desenvolvimento, o React precisa de `'unsafe-eval'`
 *   para montar a pilha de erro do servidor no navegador; em produção, não.
 * - Estilo inline é a única exceção (componentes e gráficos usam `style`). Sem nonce no `style-src`: com um nonce
 *   ali, o navegador passaria a ignorar o `'unsafe-inline'`.
 * - Nada de `upgrade-insecure-requests`: no `next start` local, em http, ele quebraria os próprios arquivos.
 */
export function politicaDeConteudo(nonce: string, desenvolvimento = false): string {
  const diretivas: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": [
      "'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
      ...(desenvolvimento ? ["'unsafe-eval'"] : []),
    ],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", AVATARES_DO_GITHUB],
    "font-src": ["'self'"],
    "connect-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'", LOGIN_DO_GITHUB],
    "frame-ancestors": ["'none'"],
  };
  return Object.entries(diretivas)
    .map(([diretiva, fontes]) => `${diretiva} ${fontes.join(" ")}`)
    .join("; ");
}

/** Nonce novo por requisição: 128 bits aleatórios em base64, imprevisível para quem tenta injetar script. */
export function gerarNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

/** Os cabeçalhos fixos, iguais em toda resposta. */
export const CABECALHOS_FIXOS: readonly { key: string; value: string }[] = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  },
  // Para navegador sem suporte a frame-ancestors.
  { key: "X-Frame-Options", value: "DENY" },
];
