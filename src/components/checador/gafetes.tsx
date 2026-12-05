"use client";

import { useEffect, useRef, useState } from "react";
import { gafeteFotoAction } from "@/actions/gafete";
import { descargarPng, gafeteSvg, imprimirGafetes } from "@/lib/gafete";

export interface Gafete { id: string; nombre: string; puesto: string; token: string; rostro: boolean; foto?: string | null }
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

/** Foto cuadrada (recorte al centro), chica para guardarla en el perfil. */
async function fotoCuadrada(file: File, lado = 480): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((ok, mal) => { img.onload = ok; img.onerror = mal; img.src = url; });
    const m = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement("canvas");
    c.width = lado;
    c.height = lado;
    c.getContext("2d")!.drawImage(img, (img.naturalWidth - m) / 2, (img.naturalHeight - m) / 2, m, m, 0, 0, lado, lado);
    return c.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Un gafete con sus botones de foto, descargar e imprimir. */
export function GafeteCard({ g: inicial, grande = false, editable = false }: { g: Gafete; grande?: boolean; editable?: boolean }) {
  const [g, setG] = useState(inicial);
  const [subiendo, setSubiendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const archivoRef = useRef<HTMLInputElement>(null);
  const svg = useSvg(g);
  const ponerFoto = async (foto: string | null) => {
    setSubiendo(true);
    setError(null);
    const r = await gafeteFotoAction(g.id, foto);
    setSubiendo(false);
    if (!r.ok) return setError(r.error ?? "No se pudo guardar la foto.");
    setG((x) => ({ ...x, foto }));
  };
  return (
    <div className="flex flex-col items-center gap-2">
      <div className={`${grande ? "w-[260px] sm:w-[300px]" : "w-[170px]"} aspect-[540/860] overflow-hidden rounded-2xl [&>svg]:h-full [&>svg]:w-full shadow-lg ring-1 ring-slate-200`} dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}>
        {svg ? undefined : <div className="h-full w-full animate-pulse bg-slate-100" />}
      </div>
      {!grande && <p className="max-w-[170px] truncate text-center text-xs font-semibold text-slate-700">{g.nombre}{g.rostro && <span title="Rostro registrado"> · 🙂</span>}</p>}
      {editable && (
        <div className="flex flex-wrap justify-center gap-1.5">
          <input ref={archivoRef} type="file" accept="image/*" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { try { await ponerFoto(await fotoCuadrada(f)); } catch { setError("No se pudo leer esa imagen."); } } }} />
          <button type="button" disabled={subiendo} onClick={() => archivoRef.current?.click()} className={`rounded-md px-2.5 py-1 text-xs font-semibold disabled:opacity-50 ${g.foto ? "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50" : "bg-brand-600 text-white hover:bg-brand-700"}`}>
            {subiendo ? "Guardando…" : g.foto ? "📷 Cambiar foto" : "📷 Subir foto"}
          </button>
          {g.foto && !subiendo && <button type="button" onClick={() => void ponerFoto(null)} className="rounded-md px-2 py-1 text-xs text-red-700 underline">Quitar</button>}
        </div>
      )}
      {error && <p className="max-w-[260px] text-center text-xs font-semibold text-red-700">{error}</p>}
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
