/**
 * Converte os quadros do roteiro (`apps/web/e2e/gif/roteiro.gif.ts`) no GIF do README, `docs/img/roteiro.gif`.
 *
 *   npm run gif:roteiro
 *
 * Precisa do `ffmpeg` no PATH. A paleta é gerada do próprio vídeo, para o GIF ficar nítido e pequeno.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const raiz = resolve(import.meta.dirname, "..");
const lista = join(raiz, "apps/web/test-results/gif/quadros/quadros.txt");
const destino = join(raiz, "docs/img/roteiro.gif");

if (!existsSync(lista)) {
  console.error(`Sem ${lista}: rode o roteiro antes (npm run gif:roteiro).`);
  process.exit(1);
}

mkdirSync(join(raiz, "docs/img"), { recursive: true });
const filtro =
  "fps=8,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];" +
  "[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle";
const ffmpeg = spawnSync(
  "ffmpeg",
  ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lista, "-vf", filtro, destino],
  { stdio: "inherit" },
);
if (ffmpeg.error) {
  console.error("O ffmpeg não foi encontrado no PATH.");
  process.exit(1);
}
if (ffmpeg.status !== 0) process.exit(ffmpeg.status ?? 1);
console.log(`${destino}: ${(statSync(destino).size / 1024 / 1024).toFixed(1)} MB`);
