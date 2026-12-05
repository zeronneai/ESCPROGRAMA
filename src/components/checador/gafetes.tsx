"use client";

import { useEffect, useState } from "react";
import { descargarPng, gafeteSvg, imprimirGafetes } from "@/lib/gafete";

export interface Gafete { id: string; nombre: string; puesto: string; token: string; rostro: boolean }
const archivo = (n: string) => `gafete-${n.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`;

function useSvg(g: Gafete) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    void gafeteSvg(g).then((s) => vivo && setSvg(s));
    return () => { vivo = false; };
  }, [g]);
  return svg;
}

/** Un gafete con sus botones de descargar e imprimir. */
export function GafeteCard({ g, grande = false }: { g: Gafete; grande?: boolean }) {
  const svg = useSvg(g);
  return (
    <div className="flex flex-col items-center gap-2">
      <div className={`${grande ? "w-[260px] sm:w-[300px]" : "w-[170px]"} aspect-[540/860] overflow-hidden rounded-2xl [&>svg]:h-full [&>svg]:w-full shadow-lg ring-1 ring-slate-200`} dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}>
        {svg ? undefined : <div className="h-full w-full animate-pulse bg-slate-100" />}
      </div>
      {!grande && <p className="max-w-[170px] truncate text-center text-xs font-semibold text-slate-700">{g.nombre}{g.rostro && <span title="Rostro registrado"> · 🙂</span>}</p>}
      <div className="flex gap-1.5">
        <button type="button" disabled={!svg} onClick={() => svg && void descargarPng(svg, archivo(g.nombre))} className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">⬇ PNG</button>
        <button type="button" disabled={!svg} onClick={() => svg && imprimirGafetes([svg])} className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">🖨 Imprimir</button>
      </div>
    </div>
  );
}

/** Todos los gafetes (comprador): imprimir todos en hojas carta. */
export function ImprimirTodos({ gafetes }: { gafetes: Gafete[] }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy || !gafetes.length}
      onClick={async () => {
        setBusy(true);
        try {
          imprimirGafetes(await Promise.all(gafetes.map((g) => gafeteSvg(g))));
        } finally {
          setBusy(false);
        }
      }}
      className="rounded-md bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
    >
      {busy ? "Armando…" : `🖨 Imprimir todos (${gafetes.length})`}
    </button>
  );
}
