"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { subirDescripcionPuestoAction } from "@/actions/documentos";
import { Card } from "@/components/ui";
import { ORGANIGRAMA, type NodoOrg } from "@/lib/organigrama";

export interface PersonaOrg { id: string; nombre: string; puesto: string; foto: string | null; sin_portal: boolean }
export interface DescripcionPuesto { id: string; puesto: string; version: string; fecha_emision: string; nombre_archivo: string; autor_nombre: string | null }

const fecha = (f: string) => new Date(`${f}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" });

/**
 * Organigrama de ESC en Documentos. Al picar un puesto se ve su descripcion de puesto (PDF). La suben
 * el Coordinador SGI, el Director General y la Gerente General; todos la pueden ver.
 */
const iniciales = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join("").toUpperCase();

function Avatar({ p, chico }: { p: PersonaOrg; chico?: boolean }) {
  const t = chico ? "h-6 w-6 text-[10px]" : "h-9 w-9 text-xs";
  return p.foto ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={p.foto} alt="" className={`${t} shrink-0 rounded-full object-cover ring-2 ring-white`} />
  ) : (
    <span className={`${t} flex shrink-0 items-center justify-center rounded-full bg-slate-200 font-bold text-slate-600 ring-2 ring-white`}>{iniciales(p.nombre)}</span>
  );
}

function Gente({ lista }: { lista: PersonaOrg[] }) {
  if (!lista.length) return <p className="px-1 text-center text-[11px] italic text-slate-400">Vacante</p>;
  return (
    <ul className="space-y-1">
      {lista.map((p) => (
        <li key={p.id} className="flex items-center gap-1.5 rounded-lg bg-white px-1.5 py-1 text-[11px] leading-tight text-slate-700 ring-1 ring-slate-200">
          <Avatar p={p} chico />
          <span className="min-w-0 flex-1 truncate" title={p.nombre}>{p.nombre}</span>
        </li>
      ))}
    </ul>
  );
}

export function Organigrama({ descripciones, edita, personas = [] }: { descripciones: DescripcionPuesto[]; edita: boolean; personas?: PersonaOrg[] }) {
  const [sel, setSel] = useState<string | null>(null);
  const de = new Map(descripciones.map((d) => [d.puesto, d]));
  const por = new Map<string, PersonaOrg[]>();
  for (const p of personas) por.set(p.puesto, [...(por.get(p.puesto) ?? []), p]);
  const enArbol = new Set<string>();
  const marca = (n: NodoOrg) => { enArbol.add(n.puesto); n.hijos?.forEach(marca); };
  marca(ORGANIGRAMA);
  const fuera = [...por.keys()].filter((k) => !enArbol.has(k));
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
        <p className="text-xs text-slate-500">Debajo de cada puesto está quién lo ocupa. Pica un puesto para ver su descripción de puesto. ✓ = ya tiene descripción.{edita && " Tú puedes subirla o cambiarla."}</p>
      </div>
      <div className="flex flex-col items-center gap-0">
        <div className="w-56 space-y-1">{nivel(director, 0)}<Gente lista={por.get(director.puesto) ?? []} /></div>
        <div className="h-5 w-0.5 bg-slate-300" />
        <div className="w-56 space-y-1">{nivel(gerente, 1)}<Gente lista={por.get(gerente.puesto) ?? []} /></div>
        <div className="h-5 w-0.5 bg-slate-300" />
        <div className="w-full border-t-2 border-slate-300" />
        <div className="grid w-full grid-cols-2 gap-3 pt-4 sm:grid-cols-3 lg:grid-cols-5">
          {gerente.hijos!.map((h) => (
            <div key={h.puesto} className="space-y-2">
              {nivel(h, 2)}
              <Gente lista={por.get(h.puesto) ?? []} />
              {h.hijos?.map((x) => (
                <div key={x.puesto} className="flex items-stretch gap-1.5 pl-3">
                  <span className="w-2 border-b-2 border-l-2 border-slate-300 pb-4" />
                  <div className="flex-1 space-y-1">{nivel(x, 3)}<Gente lista={por.get(x.puesto) ?? []} /></div>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      {fuera.length > 0 && (
        <div className="flex flex-wrap gap-3 border-t border-slate-200 pt-3">
          {fuera.map((k) => (
            <div key={k} className="w-48 space-y-1">
              <p className="text-center text-xs font-bold text-slate-600">{k}</p>
              <Gente lista={por.get(k)!} />
            </div>
          ))}
        </div>
      )}
      {sel && <Detalle puesto={sel} d={de.get(sel) ?? null} edita={edita} gente={por.get(sel) ?? []} onCerrar={() => setSel(null)} />}
    </Card>
  );
}

function Detalle({ puesto, d, edita, gente, onCerrar }: { puesto: string; d: DescripcionPuesto | null; edita: boolean; gente: PersonaOrg[]; onCerrar: () => void }) {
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
      <div className="mt-2 flex flex-wrap gap-2">
        {gente.length ? gente.map((p) => (
          <span key={p.id} className="flex items-center gap-2 rounded-full bg-white py-1 pl-1 pr-3 text-sm text-slate-800 ring-1 ring-slate-200">
            <Avatar p={p} />
            {p.nombre}
            {p.sin_portal && <span className="text-[10px] text-slate-400">sin portal</span>}
          </span>
        )) : <span className="text-sm italic text-slate-500">Nadie ocupa este puesto todavía.</span>}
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
