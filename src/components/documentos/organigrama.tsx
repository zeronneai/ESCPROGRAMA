"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { subirDescripcionPuestoAction } from "@/actions/documentos";
import { Card } from "@/components/ui";
import { ORGANIGRAMA, type NodoOrg } from "@/lib/organigrama";

export interface DescripcionPuesto { id: string; puesto: string; version: string; fecha_emision: string; nombre_archivo: string; autor_nombre: string | null }

const fecha = (f: string) => new Date(`${f}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" });

/**
 * Organigrama de ESC en Documentos. Al picar un puesto se ve su descripcion de puesto (PDF). La suben
 * el Coordinador SGI, el Director General y la Gerente General; todos la pueden ver.
 */
export function Organigrama({ descripciones, edita }: { descripciones: DescripcionPuesto[]; edita: boolean }) {
  const [sel, setSel] = useState<string | null>(null);
  const de = new Map(descripciones.map((d) => [d.puesto, d]));
  const nivel = (n: NodoOrg, tono: 0 | 1 | 2 | 3) => {
    const tiene = de.has(n.puesto);
    const estilos = ["bg-[#1e3a8a] text-white", "bg-[#2563eb] text-white", "bg-[#3b82f6] text-white", "bg-[#bfdbfe] text-[#1e3a8a]"][tono];
    return (
      <button
        type="button"
        onClick={() => setSel(sel === n.puesto ? null : n.puesto)}
        className={`relative w-full rounded-xl px-3 py-2.5 text-center text-sm font-bold leading-tight shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${estilos} ${sel === n.puesto ? "ring-4 ring-amber-300" : ""}`}
      >
        {n.puesto}
        <span className={`absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full text-[10px] ${tiene ? "bg-green-500 text-white" : "bg-white text-slate-400 ring-1 ring-slate-300"}`} title={tiene ? "Tiene descripción de puesto" : "Sin descripción de puesto"}>
          {tiene ? "✓" : "–"}
        </span>
      </button>
    );
  };
  const director = ORGANIGRAMA;
  const gerente = director.hijos![0];
  return (
    <Card className="space-y-4 p-4">
      <div>
        <h2 className="text-base font-bold text-slate-900">Organigrama</h2>
        <p className="text-xs text-slate-500">Pica un puesto para ver su descripción de puesto. ✓ = ya tiene descripción.{edita && " Tú puedes subirla o cambiarla."}</p>
      </div>
      <div className="flex flex-col items-center gap-0">
        <div className="w-56">{nivel(director, 0)}</div>
        <div className="h-5 w-0.5 bg-slate-300" />
        <div className="w-56">{nivel(gerente, 1)}</div>
        <div className="h-5 w-0.5 bg-slate-300" />
        <div className="w-full border-t-2 border-slate-300" />
        <div className="grid w-full grid-cols-2 gap-3 pt-4 sm:grid-cols-3 lg:grid-cols-5">
          {gerente.hijos!.map((h) => (
            <div key={h.puesto} className="space-y-2">
              {nivel(h, 2)}
              {h.hijos?.map((x) => (
                <div key={x.puesto} className="flex items-stretch gap-1.5 pl-3">
                  <span className="w-2 border-b-2 border-l-2 border-slate-300 pb-4" />
                  <div className="flex-1">{nivel(x, 3)}</div>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      {sel && <Detalle puesto={sel} d={de.get(sel) ?? null} edita={edita} onCerrar={() => setSel(null)} />}
    </Card>
  );
}

function Detalle({ puesto, d, edita, onCerrar }: { puesto: string; d: DescripcionPuesto | null; edita: boolean; onCerrar: () => void }) {
  const router = useRouter();
  const archivo = useRef<HTMLInputElement>(null);
  const [version, setVersion] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const subir = async (f: File) => {
    const fd = new FormData();
    fd.set("puesto", puesto);
    fd.set("file", f);
    const n = d ? parseInt(d.version, 10) : NaN;
    fd.set("version", version.trim() || (d ? (Number.isFinite(n) ? String(n + 1).padStart(2, "0") : "02") : "01"));
    if (d) fd.set("reemplaza", d.id);
    setBusy(true);
    setMsg(null);
    const r = await subirDescripcionPuestoAction(fd);
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, t: r.error });
    setMsg({ ok: true, t: d ? "Se subió la versión nueva; la anterior queda en el historial." : "Descripción de puesto guardada." });
    router.refresh();
  };
  return (
    <div className="rounded-xl border-2 border-amber-300 bg-amber-50/40 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Descripción de puesto</p>
          <p className="text-lg font-bold text-slate-900">{puesto}</p>
        </div>
        <button type="button" onClick={onCerrar} className="text-xl text-slate-400" aria-label="Cerrar">×</button>
      </div>
      {d ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-600">Versión {d.version} · {fecha(d.fecha_emision)}{d.autor_nombre ? ` · subió ${d.autor_nombre}` : ""}</span>
          <a href={`/api/documentos/${d.id}`} target="_blank" rel="noreferrer" className="rounded-full bg-brand-600 px-3 py-1.5 font-medium text-white hover:bg-brand-700">Ver PDF</a>
          <a href={`/api/documentos/${d.id}?descargar=1`} className="rounded-full border border-slate-300 bg-white px-3 py-1.5 text-slate-700 hover:bg-slate-100">Descargar</a>
        </div>
      ) : (
        <p className="mt-2 text-sm text-slate-600">Todavía no tiene descripción de puesto.</p>
      )}
      {edita && (
        <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-amber-200 pt-3">
          <input ref={archivo} type="file" accept="application/pdf" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void subir(f); }} />
          <label className="text-xs text-slate-600">
            Versión
            <input value={version} onChange={(e) => setVersion(e.target.value)} maxLength={20} placeholder={d ? "Ej. 02" : "01"} className="mt-0.5 block w-20 rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
          </label>
          <button type="button" disabled={busy} onClick={() => archivo.current?.click()} className="rounded-md bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
            {busy ? "Subiendo…" : d ? "⬆ Subir versión nueva (PDF)" : "⬆ Subir descripción (PDF)"}
          </button>
          {msg && <p className={`w-full text-sm font-semibold ${msg.ok ? "text-green-700" : "text-red-700"}`}>{msg.t}</p>}
        </div>
      )}
    </div>
  );
}
