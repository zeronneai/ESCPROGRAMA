"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AjustarFoto } from "@/components/checador/ajustar-foto";
import { gafeteNombreAction, gafeteDatosAction, gafeteExternoAltaAction, gafeteFotoAction, gafetePuestoAction } from "@/actions/gafete";
import { descargarPng, gafeteSvg, imprimirGafetes, institucionalSvg, vueltaSvg, type DatosVuelta } from "@/lib/gafete";

export interface Gafete { id: string; nombre: string; puesto: string; token: string; rostro: boolean; foto?: string | null; datos?: DatosVuelta | null; sin_portal?: boolean; falta_ingreso?: boolean; alta_por?: string | null }
const slug = (n: string) => n.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-");

function useSvgs(g: Gafete) {
  const [s, setS] = useState<{ frente: string; vuelta: string } | null>(null);
  useEffect(() => {
    let vivo = true;
    void Promise.all([gafeteSvg(g), vueltaSvg(g)]).then(([frente, vuelta]) => vivo && setS({ frente, vuelta }));
    return () => { vivo = false; };
  }, [g]);
  return s;
}

const btn = "rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50";

/** Vista de un lado del gafete (SVG). */
function Lado({ svg, ancho }: { svg: string | null | undefined; ancho: string }) {
  return (
    <div className={`${ancho} aspect-[540/860] overflow-hidden rounded-2xl shadow-lg ring-1 ring-slate-200 [&>svg]:h-full [&>svg]:w-full`} dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}>
      {svg ? undefined : <div className="h-full w-full animate-pulse bg-slate-100" />}
    </div>
  );
}

/** Un gafete (frente y vuelta) con sus botones de foto, datos de la vuelta, descargar e imprimir. */
/** imprimible = puede descargar e imprimir (solo el comprador). */
export function GafeteCard({ g: inicial, grande = false, editable = false, conDatos = false, imprimible = true, puestos }: { g: Gafete; grande?: boolean; editable?: boolean; conDatos?: boolean; imprimible?: boolean; puestos?: readonly string[] }) {
  const [g, setG] = useState(inicial);
  // Si la pagina se recarga con datos nuevos (nombre, puesto...), la tarjeta los toma.
  useEffect(() => setG(inicial), [inicial]);
  const [lado, setLado] = useState<"frente" | "vuelta">("frente");
  const [subiendo, setSubiendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editando, setEditando] = useState(false);
  const archivoRef = useRef<HTMLInputElement>(null);
  const svgs = useSvgs(g);
  const [ajustar, setAjustar] = useState<File | null>(null);
  const ponerFoto = async (foto: string | null) => {
    setSubiendo(true);
    setError(null);
    const r = await gafeteFotoAction(g.id, foto);
    setSubiendo(false);
    if (!r.ok) return setError(r.error ?? "No se pudo guardar la foto.");
    setG((x) => ({ ...x, foto }));
  };
  const ancho = grande ? "w-[260px] sm:w-[300px]" : "w-[170px]";
  const sinEmergencia = !g.datos?.emergencia_telefono;
  return (
    <div className={`flex ${grande ? "flex-col gap-6 lg:flex-row lg:items-start" : "flex-col items-center gap-2"}`}>
      <div className="flex flex-col items-center gap-2">
        {grande ? (
          <div className="flex flex-wrap justify-center gap-4">
            <div className="space-y-1 text-center"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Frente</p><Lado svg={svgs?.frente} ancho={ancho} /></div>
            <div className="space-y-1 text-center"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Vuelta</p><Lado svg={svgs?.vuelta} ancho={ancho} /></div>
          </div>
        ) : (
          <>
            <button type="button" onClick={() => setLado((l) => (l === "frente" ? "vuelta" : "frente"))} title="Voltear">
              <Lado svg={lado === "frente" ? svgs?.frente : svgs?.vuelta} ancho={ancho} />
            </button>
            <p className="max-w-[170px] truncate text-center text-xs font-semibold text-slate-700">
              {g.nombre}{g.rostro && <span title="Rostro registrado"> · 🙂</span>}{sinEmergencia && <span title="Falta su contacto de emergencia" className="text-amber-600"> · ⚠</span>}
            </p>
            {g.sin_portal && <p className="-mt-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Sin portal</p>}
            {g.sin_portal && editable && <CambiarNombre id={g.id} nombre={g.nombre} onCambiado={(nombre) => setG((x) => ({ ...x, nombre }))} />}
            {puestos && puestos.length > 0 && (
              <select
                value={puestos.includes(g.puesto) ? g.puesto : ""}
                disabled={subiendo}
                onChange={async (e) => {
                  const p = e.target.value;
                  if (!p) return;
                  setSubiendo(true);
                  setError(null);
                  const r = await gafetePuestoAction(g.id, p);
                  setSubiendo(false);
                  if (!r.ok) return setError(r.error ?? "No se pudo cambiar el puesto.");
                  setG((x) => ({ ...x, puesto: p }));
                }}
                className="w-[170px] rounded-md border border-slate-300 px-1.5 py-1 text-xs"
                title="Puesto que sale en el gafete"
              >
                {!puestos.includes(g.puesto) && <option value="">{g.puesto}</option>}
                {puestos.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            )}
            <button type="button" onClick={() => setLado((l) => (l === "frente" ? "vuelta" : "frente"))} className="text-[11px] font-semibold text-brand-700 underline">↻ Ver {lado === "frente" ? "vuelta" : "frente"}</button>
          </>
        )}
        {editable && (
          <div className="flex flex-wrap justify-center gap-1.5">
            <input ref={archivoRef} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setAjustar(f); }} />
            {ajustar && <AjustarFoto file={ajustar} onCancelar={() => setAjustar(null)} onListo={async (foto) => { await ponerFoto(foto); setAjustar(null); }} />}
            <button type="button" disabled={subiendo} onClick={() => archivoRef.current?.click()} className={g.foto ? btn : "rounded-md bg-brand-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"}>
              {subiendo ? "Guardando…" : g.foto ? "📷 Cambiar foto" : "📷 Subir foto"}
            </button>
            {g.foto && !subiendo && <button type="button" onClick={async () => { try { const b = await (await fetch(g.foto!)).blob(); setAjustar(new File([b], "foto.jpg", { type: b.type || "image/jpeg" })); } catch { setError("No se pudo abrir la foto."); } }} className={btn}>✂ Ajustar</button>}
            {g.foto && !subiendo && <button type="button" onClick={() => void ponerFoto(null)} className="rounded-md px-2 py-1 text-xs text-red-700 underline">Quitar</button>}
            {!conDatos && <button type="button" onClick={() => setEditando((x) => !x)} className={btn}>✎ Datos de la vuelta</button>}
          </div>
        )}
        {error && <p className="max-w-[260px] text-center text-xs font-semibold text-red-700">{error}</p>}
        {imprimible && <div className="flex flex-wrap justify-center gap-1.5">
          <button type="button" disabled={!svgs} onClick={() => svgs && void descargarPng(svgs.frente, `gafete-${slug(g.nombre)}-frente.png`)} className={btn}>⬇ Frente</button>
          <button type="button" disabled={!svgs} onClick={() => svgs && void descargarPng(svgs.vuelta, `gafete-${slug(g.nombre)}-vuelta.png`)} className={btn}>⬇ Vuelta</button>
          <button type="button" disabled={!svgs} onClick={() => svgs && imprimirGafetes([svgs])} className={btn}>🖨 Imprimir</button>
        </div>}
      </div>
      {(conDatos || editando) && editable && (
        <DatosForm g={g} onGuardado={(datos) => { setG((x) => ({ ...x, datos })); setEditando(false); }} compacto={!conDatos} />
      )}
    </div>
  );
}

const SANGRE = ["", "O+", "O-", "A+", "A-", "B+", "B-", "AB+", "AB-"];

/** Datos de la vuelta: contacto de emergencia (y opcional sangre y alergias). */
function DatosForm({ g, onGuardado, compacto }: { g: Gafete; onGuardado: (d: DatosVuelta) => void; compacto: boolean }) {
  const [d, setD] = useState<DatosVuelta>(g.datos ?? {});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const campo = (k: keyof DatosVuelta, etiqueta: string, extra: Partial<React.InputHTMLAttributes<HTMLInputElement>> = {}) => (
    <label className="block text-sm">
      <span className="font-semibold text-slate-700">{etiqueta}</span>
      <input value={d[k] ?? ""} onChange={(e) => { setD({ ...d, [k]: e.target.value }); setMsg(null); }} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-base sm:text-sm" {...extra} />
    </label>
  );
  return (
    <form
      className={`space-y-3 rounded-xl border border-slate-200 bg-white p-4 ${compacto ? "w-[260px]" : "w-full max-w-md"}`}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const r = await gafeteDatosAction(g.id, d);
        setBusy(false);
        if (!r.ok) return setMsg({ ok: false, t: r.error ?? "No se pudo guardar." });
        setMsg({ ok: true, t: "Guardado. Ya sale en la vuelta del gafete." });
        onGuardado(d);
      }}
    >
      <div>
        <p className="font-semibold text-slate-900">Datos para la vuelta del gafete</p>
        <p className="text-xs text-slate-500">Se imprimen atrás del gafete, junto con los datos de la empresa.</p>
      </div>
      <p className="text-xs font-bold uppercase tracking-wide text-red-700">En caso de emergencia avisar a</p>
      {campo("emergencia_nombre", "Nombre", { maxLength: 60, placeholder: "Ej. María López" })}
      {campo("emergencia_parentesco", "Parentesco", { maxLength: 30, placeholder: "Ej. Esposa, mamá, hermano" })}
      {campo("emergencia_telefono", "Teléfono", { maxLength: 25, inputMode: "tel", placeholder: "Ej. 614 123 4567" })}
      <div className="grid grid-cols-[90px,1fr] gap-2">
        <label className="block text-sm">
          <span className="font-semibold text-slate-700">Sangre</span>
          <select value={d.sangre ?? ""} onChange={(e) => setD({ ...d, sangre: e.target.value })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-2 text-base sm:text-sm">
            {SANGRE.map((s) => <option key={s} value={s}>{s || "—"}</option>)}
          </select>
        </label>
        {campo("alergias", "Alergias (opcional)", { maxLength: 80, placeholder: "Ej. Penicilina" })}
      </div>
      <p className="text-[11px] text-slate-500">Tipo de sangre y alergias son opcionales: solo se ponen si quieres que vengan en tu gafete.</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {campo("curp", "CURP (si te la sabes)", { maxLength: 18, autoCapitalize: "characters", placeholder: "18 letras y números" })}
        {campo("nss", "NSS (si te lo sabes)", { maxLength: 14, inputMode: "numeric", placeholder: "11 números" })}
      </div>
      <p className="text-[11px] text-slate-500">La CURP y el NSS se imprimen en la vuelta del gafete, abajo del contacto de emergencia, para mayor seguridad en caso de un accidente o una emergencia médica.</p>
      <button type="submit" disabled={busy} className="w-full rounded-md bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">{busy ? "Guardando…" : "Guardar datos"}</button>
      {msg && <p className={`text-sm font-semibold ${msg.ok ? "text-green-700" : "text-red-700"}`}>{msg.t}</p>}
    </form>
  );
}

/** Todos los gafetes (comprador): imprimir todos a doble cara en hojas carta. */
/** Le falta algo de la vuelta: contacto de emergencia, sangre, CURP o NSS. */
const faltaVuelta = (g: Gafete) => {
  const d = g.datos;
  return !d?.emergencia_nombre || !d?.emergencia_telefono || !d?.sangre || !d?.curp || !d?.nss;
};

/** Solo la vuelta del gafete personal, para ir a recabar los datos a mano. */
export function ImprimirVueltas({ gafetes }: { gafetes: Gafete[] }) {
  const [busy, setBusy] = useState(false);
  const [abierto, setAbierto] = useState(false);
  const faltan = gafetes.filter(faltaVuelta);
  const imprimir = async (lista: Gafete[]) => {
    setBusy(true);
    try {
      imprimirGafetes(await Promise.all(lista.map(async (g) => ({ frente: await vueltaSvg(g) }))));
    } finally {
      setBusy(false);
      setAbierto(false);
    }
  };
  return (
    <div className="relative">
      <button type="button" disabled={busy || !gafetes.length} onClick={() => setAbierto((a) => !a)} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
        {busy ? "Armando…" : "🖨 Solo vueltas ▾"}
      </button>
      {abierto && (
        <div className="absolute right-0 z-20 mt-1 w-72 space-y-1 rounded-lg border border-slate-200 bg-white p-2 text-sm shadow-lg">
          <p className="px-2 pb-1 text-xs text-slate-500">Imprime solo la parte de atrás del gafete personal, para que cada quien llene a mano lo que falta.</p>
          <button type="button" disabled={!faltan.length} onClick={() => void imprimir(faltan)} className="block w-full rounded-md px-2 py-2 text-left hover:bg-slate-100 disabled:opacity-50">
            A los que les falta información <b>({faltan.length})</b>
          </button>
          <button type="button" onClick={() => void imprimir(gafetes)} className="block w-full rounded-md px-2 py-2 text-left hover:bg-slate-100">
            A todos <b>({gafetes.length})</b>
          </button>
        </div>
      )}
    </div>
  );
}

export function ImprimirTodos({ gafetes }: { gafetes: Gafete[] }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy || !gafetes.length}
      onClick={async () => {
        setBusy(true);
        try {
          imprimirGafetes(await Promise.all(gafetes.map(async (g) => ({ frente: await gafeteSvg(g), vuelta: await vueltaSvg(g) }))));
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

/** Gafete institucional (igual para todos): politica y objetivos al frente; mision, vision y valores atras. */
export function GafeteInstitucional({ personas, soloVer = false }: { personas: number; soloVer?: boolean }) {
  const [s, setS] = useState<{ frente: string; vuelta: string } | null>(null);
  const [copias, setCopias] = useState(Math.max(1, personas));
  useEffect(() => {
    void Promise.all([institucionalSvg("frente"), institucionalSvg("vuelta")]).then(([frente, vuelta]) => setS({ frente, vuelta }));
  }, []);
  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
      <div className="flex flex-wrap justify-center gap-4">
        <div className="space-y-1 text-center"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Frente</p><Lado svg={s?.frente} ancho="w-[260px] sm:w-[300px]" /></div>
        <div className="space-y-1 text-center"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Vuelta</p><Lado svg={s?.vuelta} ancho="w-[260px] sm:w-[300px]" /></div>
      </div>
      <div className="space-y-3 text-sm text-slate-700">
        <p>Es igual para todos. Va junto al gafete personal en el mismo portagafete (o atrás de él).</p>
{!soloVer && (<>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!s} onClick={() => s && void descargarPng(s.frente, "gafete-institucional-frente.png")} className={btn}>⬇ Frente</button>
          <button type="button" disabled={!s} onClick={() => s && void descargarPng(s.vuelta, "gafete-institucional-vuelta.png")} className={btn}>⬇ Vuelta</button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2">Copias <input type="number" min={1} max={120} value={copias} onChange={(e) => setCopias(Math.max(1, Math.min(120, Number(e.target.value) || 1)))} className="w-20 rounded-md border border-slate-300 px-2 py-1.5" /></label>
          <button type="button" disabled={!s} onClick={() => s && imprimirGafetes(Array.from({ length: copias }, () => s))} className="rounded-md bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">🖨 Imprimir {copias}</button>
        </div>
        </>)}
        {soloVer && <p className="text-xs text-slate-500">Solo para ver: lo descarga e imprime Compras.</p>}
        <p className="text-xs text-slate-500">Se imprime a doble cara: 6 por hoja carta, la hoja de vueltas va en espejo para que cada vuelta caiga detrás de su frente (voltear por el lado largo).</p>
      </div>
    </div>
  );
}

/** Alta de un colaborador sin portal (supervisor de almacen, gerente o comprador). Queda tambien en Vacaciones. */
export function AgregarSinPortal({ puestos }: { puestos: readonly string[] }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [nombre, setNombre] = useState("");
  const [puesto, setPuesto] = useState<string>(puestos[0] ?? "Auxiliar de Almacén");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!abierto) return <button type="button" onClick={() => setAbierto(true)} className="rounded-md border border-brand-600 px-3 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50">+ Agregar persona sin portal</button>;
  return (
    <form
      className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const r = await gafeteExternoAltaAction(nombre, puesto);
        setBusy(false);
        if (!r.ok) return setError(r.error ?? "No se pudo dar de alta.");
        setNombre("");
        setAbierto(false);
        router.refresh();
      }}
    >
      <label className="text-sm">
        <span className="font-semibold text-slate-700">Nombre completo</span>
        <input value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={120} autoFocus className="mt-1 block w-64 rounded-md border border-slate-300 px-3 py-2 text-base sm:text-sm" />
      </label>
      <label className="text-sm">
        <span className="font-semibold text-slate-700">Puesto</span>
        <select value={puesto} onChange={(e) => setPuesto(e.target.value)} className="mt-1 block rounded-md border border-slate-300 px-2 py-2 text-base sm:text-sm">
          {puestos.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </label>
      <button type="submit" disabled={busy || nombre.trim().length < 3} className="rounded-md bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">{busy ? "Guardando…" : "Dar de alta"}</button>
      <button type="button" onClick={() => setAbierto(false)} className="px-2 py-2 text-sm text-slate-500">Cancelar</button>
      {error && <p className="w-full text-sm font-semibold text-red-700">{error}</p>}
      <p className="w-full text-xs text-slate-500">Le sale también a la gerente en Vacaciones para que capture su fecha de ingreso y días.</p>
    </form>
  );
}


/** Colaborador sin portal: corregir su nombre (no sale en Usuarios). */
function CambiarNombre({ id, nombre, onCambiado }: { id: string; nombre: string; onCambiado: (nombre: string) => void }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [v, setV] = useState(nombre);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!abierto) return <button type="button" onClick={() => { setV(nombre); setErr(null); setAbierto(true); }} className="text-xs font-medium text-brand-700 underline">✏ Cambiar nombre</button>;
  const guardar = async () => {
    setBusy(true);
    setErr(null);
    const r = await gafeteNombreAction(id, v);
    setBusy(false);
    if (!r.ok) return setErr(r.error ?? "No se pudo guardar");
    onCambiado(v.trim().replace(/\s+/g, " "));
    setAbierto(false);
    router.refresh();
  };
  return (
    <div className="w-full max-w-[240px] space-y-1">
      <input value={v} onChange={(e) => setV(e.target.value)} maxLength={120} autoFocus placeholder="Nombre completo" onKeyDown={(e) => { if (e.key === "Enter") void guardar(); if (e.key === "Escape") setAbierto(false); }} className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
      <div className="flex justify-center gap-2">
        <button type="button" disabled={busy || v.trim().length < 3} onClick={() => void guardar()} className="rounded-md bg-brand-600 px-3 py-1 text-xs font-semibold text-white disabled:opacity-50">{busy ? "Guardando…" : "Guardar"}</button>
        <button type="button" disabled={busy} onClick={() => setAbierto(false)} className="rounded-md px-3 py-1 text-xs text-slate-600 hover:bg-slate-100">Cancelar</button>
      </div>
      {err && <p className="text-xs text-red-700">{err}</p>}
    </div>
  );
}
