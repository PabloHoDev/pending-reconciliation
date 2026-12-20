"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ROTAS, rotaAtiva } from "@/lib/rotas";
import { cn } from "@/lib/utils";

export function Navegacao() {
  const ativa = rotaAtiva(usePathname());
  return (
    <nav aria-label="Telas" className="flex flex-wrap items-center gap-1 text-sm">
      {ROTAS.map((rota) =>
        rota.pronta ? (
          <Link
            key={rota.href}
            href={rota.href}
            aria-current={ativa?.href === rota.href ? "page" : undefined}
            className={cn(
              "rounded-md px-2.5 py-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              "aria-[current=page]:bg-accent aria-[current=page]:font-medium aria-[current=page]:text-foreground",
            )}
          >
            {rota.titulo}
          </Link>
        ) : (
          <span
            key={rota.href}
            aria-disabled="true"
            title="Em breve"
            className="cursor-not-allowed rounded-md px-2.5 py-1.5 text-muted-foreground/60"
          >
            {rota.titulo}
          </span>
        ),
      )}
    </nav>
  );
}
