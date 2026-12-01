"use client";

/** Desde noviembre 2026 las facturas se suben con PDF; las de antes se capturan con folio y total. */
export const INICIO_PORTAL = "2026-11-01";
export type Periodo = "" | "antes" | "nuevas";
export interface Filtro { periodo: Periodo; desde: string; hasta: string }
export const FILTRO_VACIO: Filtro = { periodo: "", desde: "", hasta: "" };

/** La fecha (de la factura) cae en el periodo elegido. Sin fecha: solo entra en "Todas". */
export const enPeriodo = (fecha: string | null | undefined, p: Periodo, anterior = false) =>
  !p || (p === "antes" ? anterior || (!!fecha && fecha.slice(0, 10) < INICIO_PORTAL) : !anterior && !!fecha && fecha.slice(0, 10) >= INICIO_PORTAL);
export const enRango = (fecha: string | null | undefined, f: Filtro) =>
  (!f.desde || (!!fecha && fecha.slice(0, 10) >= f.desde)) && (!f.hasta || (!!fecha && fecha.slice(0, 10) <= f.hasta));

/** Filtro de facturas por fecha: antes de noviembre / de noviembre en adelante, y rango desde-hasta. */
export function FiltroFechas({ valor, onChange, etiquetaRango = "Fecha", contar }: { valor: Filtro; onChange: (f: Filtro) => void; etiquetaRango?: string; contar?: (p: Periodo) => number }) {
  const ops: [Periodo, string][] = [["", "Todas"], ["antes", "Facturas antes de noviembre"], ["nuevas", "De noviembre en adelante"]];
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm">
      <div className="flex overflow-hidden rounded-md border border-slate-300" role="group" aria-label="Fecha de la factura">
        {ops.map(([p, txt]) => (
          <button key={p || "todas"} type="button" onClick={() => onChange({ ...valor, periodo: p })} className={`px-2.5 py-1 text-xs font-semibold ${valor.periodo === p ? (p === "antes" ? "bg-amber-500 text-white" : "bg-slate-800 text-white") : "bg-white text-slate-700 hover:bg-slate-50"}`}>
            {txt}{contar ? ` ${contar(p)}` : ""}
          </button>
        ))}
      </div>
      <label className="flex items-center gap-1 text-xs text-slate-600">
        {etiquetaRango} desde
        <input type="date" value={valor.desde} onChange={(e) => onChange({ ...valor, desde: e.target.value })} className="rounded border border-slate-300 px-1.5 py-1 text-xs" />
      </label>
      <label className="flex items-center gap-1 text-xs text-slate-600">
        hasta
        <input type="date" value={valor.hasta} onChange={(e) => onChange({ ...valor, hasta: e.target.value })} className="rounded border border-slate-300 px-1.5 py-1 text-xs" />
      </label>
      {(valor.periodo || valor.desde || valor.hasta) && <button type="button" onClick={() => onChange(FILTRO_VACIO)} className="text-xs text-brand-700 underline">Quitar filtro</button>}
    </div>
  );
}
