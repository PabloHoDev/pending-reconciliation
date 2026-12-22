import { z } from "zod";

/**
 * O Zod da aplicação web. O Zod 4 testa se pode compilar validadores com `new Function` quando monta um esquema de
 * objeto; com a CSP sem `'unsafe-eval'` (ADR-0004, item 6), o navegador registra esse teste como violação, mesmo
 * com o erro engolido. `jitless` pula o teste e valida sem compilar. Precisa valer antes de qualquer esquema
 * existir, por isso toda a web importa o Zod daqui (o ESLint recusa `import … from "zod"` no resto de `apps/web`).
 */
z.config({ jitless: true });

export { z };
