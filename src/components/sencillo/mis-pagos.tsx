"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { buscarFacturasAction, tomarPagoAction, type FacturaBuscada } from "@/actions/conciliaciones";
import { FacturaForm } from "@/components/almacen/factura-form";
import { Spinner } from "@/components/ui";
import { money2 } from "@/lib/ventas";

export interface PagoPendiente { id: string; fecha: string; monto: number; moneda: string; banco: string; descripcion: string; asignado_at: string | null }
export interface PagoListo { id: string; fecha: string; monto: number; moneda: string; banco: string; tomado_at: string | null; folios: string[] }

const dia = (f: string) => new Date(`${f.slice(0, 10)}T12:00:00`).toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" });
const normF = (f: string) => f.toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * Pantalla del portal sencillo: cada pago que la jefa le avisó, en grande. Pone el folio de la factura (o sube su
 * PDF, que llena el folio solo) y guarda con un botón grande verde.
 */
export function MisPagos({ nombre, pendientes, listos, prueba, almacen, today }: { nombre: string; pendientes: PagoPendiente[]; listos: PagoListo[]; prueba: boolean; almacen: boolean; today: string }) {
  const [hechos, setHechos] = useState<Record<string, string>>({});
  const quedan = pendientes.filter((p) => !hechos[p.id]);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-slate-900 sm:text-3xl">Hola, {nombre.split(" ")[0]}</h1>
        <p className="mt-1 text-lg text-slate-700">
          {quedan.length === 0 ? "No tienes pagos pendientes. Cuando la jefa te avise de uno, aparece aquí." : quedan.length === 1 ? "Tienes 1 pago para poner su factura." : `Tienes ${quedan.length} pagos para poner su factura.`}
        </p>
      </div>

      {pendientes.map((p, i) => (
        <Pago key={p.id} pago={p} n={i + 1} prueba={prueba} almacen={almacen} today={today} hecho={hechos[p.id]} onHecho={(f) => setHechos((h) => ({ ...h, [p.id]: f }))} />
      ))}

      {listos.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-lg font-bold text-slate-800">Ya guardados</h2>
          <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            {listos.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-base">
                <span className="font-semibold text-slate-900">{money2(l.monto, l.moneda)}</span>
                <span className="text-slate-600">{l.folios.join(", ") || "-"}</span>
                <span className="rounded-full bg-green-100 px-3 py-1 text-sm font-bold text-green-800">✓ Listo</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Pago({ pago, n, prueba, almacen, today, hecho, onHecho }: { pago: PagoPendiente; n: number; prueba: boolean; almacen: boolean; today: string; hecho?: string; onHecho: (folio: string) => void }) {
  const router = useRouter();
  const [folio, setFolio] = useState("");
  const [buscando, setBuscando] = useState(false);
  const [fac, setFac] = useState<FacturaBuscada | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pend, start] = useTransition();

  const encontrada = !!fac?.venta_id && normF(fac.folio) === normF(folio);
  const buscar = async (f = folio) => {
    const x = f.trim().toUpperCase();
    setError(null);
    if (!x) return setFac(null);
    if (prueba) return setFac({ folio: x, venta_id: null, cliente: null, monto: null, moneda: null, fecha: null, pagada: false, cobrado: 0, lineas: [] });
    setBuscando(true);
    const r = await buscarFacturasAction([x]);
    setBuscando(false);
    if (!r.ok) return setError(r.error);
    setFac(r.facturas[0] ?? null);
  };

  // Liga el pago con la factura. Si la factura es más grande que lo que falta por pagar, va como abono.
  const ligar = (f: string, datos: FacturaBuscada | null) =>
    start(async () => {
      if (prueba) return setError("Es la vista de prueba: aquí no se guarda.");
      const falta = datos?.monto != null ? datos.monto * (1 - Math.min(datos.cobrado, 100) / 100) : null;
      const parcial = !!datos?.venta_id && !datos.pagada && falta != null && pago.monto < falta - 1;
      const r = await tomarPagoAction(pago.id, [f], undefined, parcial ? [f] : []);
      if (!r.ok) return setError(r.error);
      onHecho(f);
      router.refresh();
    });

  if (hecho) {
    return (
      <article className="rounded-2xl border-4 border-green-500 bg-green-50 p-5 text-center">
        <p className="text-5xl text-green-600" aria-hidden>✓</p>
        <p className="text-2xl font-black text-green-800">¡Listo! Guardado</p>
        <p className="mt-1 text-lg text-green-900">El pago de {money2(pago.monto, pago.moneda)} quedó con la factura {hecho}.</p>
      </article>
    );
  }

  return (
    <article className="space-y-4 rounded-2xl border-2 border-slate-300 bg-white p-4 shadow-sm sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-3">
        <div>
          <p className="text-sm font-bold uppercase tracking-wide text-slate-500">Pago {n}</p>
          <p className="text-3xl font-black tabular-nums text-slate-900 sm:text-4xl">{money2(pago.monto, pago.moneda)}</p>
          <p className="text-base text-slate-600">Llegó el {dia(pago.fecha)} · {pago.banco}</p>
        </div>
        <p className="max-w-md text-sm text-slate-500">{pago.descripcion}</p>
      </header>

      {/* Folio */}
      <div className="space-y-2">
        <label className="block text-xl font-bold text-slate-900" htmlFor={`folio-${pago.id}`}>Folio de la factura</label>
        <p className="text-base text-slate-600">Escribe el folio. Si la factura todavía no está en el sistema, sube su PDF en el cuadro rojo y el folio se llena solo.</p>
        <div className="flex flex-wrap gap-2">
          <input
            id={`folio-${pago.id}`}
            value={folio}
            onChange={(e) => { setFolio(e.target.value.toUpperCase()); setFac(null); setError(null); }}
            onBlur={() => void buscar()}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void buscar(); } }}
            placeholder="Ej. FP5736"
            autoComplete="off"
            className={`h-16 w-full max-w-xs rounded-xl border-4 px-4 font-mono text-3xl uppercase outline-none ${encontrada ? "border-green-500 bg-green-50" : "border-slate-300 focus:border-sky-500"}`}
          />
          {folio.trim() && !fac && (
            <button type="button" onClick={() => void buscar()} disabled={buscando} className="h-16 rounded-xl bg-sky-600 px-6 text-xl font-bold text-white hover:bg-sky-700 disabled:opacity-60">
              {buscando ? <Spinner className="h-6 w-6" /> : "Buscar"}
            </button>
          )}
        </div>
        {encontrada && (
          <p className="rounded-xl bg-green-100 px-4 py-3 text-lg font-semibold text-green-900">
            ✓ Esta factura ya está en el sistema{fac?.cliente ? ` (${fac.cliente}` : ""}{fac?.monto != null ? `${fac?.cliente ? ", " : " ("}${money2(fac.monto, fac.moneda ?? "MXN")})` : fac?.cliente ? ")" : ""}. No necesitas subir el PDF.
          </p>
        )}
        {fac && !encontrada && !prueba && <p className="text-lg font-semibold text-red-700">Esa factura todavía no está. Sube su PDF aquí abajo.</p>}
      </div>

      {/* PDF */}
      {!encontrada && (
        prueba ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border-4 border-red-500 bg-red-50 px-4 py-8 text-center">
            <span className="text-5xl text-red-600" aria-hidden>⬆</span>
            <span className="text-2xl font-black uppercase tracking-wide text-red-700 sm:text-3xl">Sube tu PDF de la factura</span>
            <span className="text-base text-red-800">Toca aquí para elegirlo (o arrástralo a este cuadro)</span>
          </div>
        ) : (
          <FacturaForm
            modo="venta"
            sencillo
            almacen={almacen}
            today={today}
            textoGuardar="Guardar"
            onLeida={(f) => { if (f) { setFolio(f); setFac(null); } }}
            onGuardada={(_id, f) => {
              const x = f.trim().toUpperCase();
              setFolio(x);
              // Recién subida: se busca para saber su total (por si el pago es solo un abono) y se liga el pago.
              void buscarFacturasAction([x]).then((r) => ligar(x, r.ok ? r.facturas[0] ?? null : null));
            }}
          />
        )
      )}

      {encontrada && (
        <button
          type="button"
          disabled={pend}
          onClick={() => ligar(fac!.folio, fac)}
          className={`flex w-full items-center justify-center gap-3 rounded-2xl px-6 py-6 text-2xl font-black uppercase text-white shadow-lg sm:text-3xl ${pend ? "bg-green-700" : "animate-pulse bg-green-600 ring-4 ring-green-300 hover:bg-green-700"}`}
        >
          {pend ? <><Spinner className="h-7 w-7" /> Guardando...</> : "✓ Guardar"}
        </button>
      )}
      {pend && !encontrada && <p className="flex items-center justify-center gap-2 text-lg text-slate-700"><Spinner className="h-6 w-6" /> Guardando el pago...</p>}
      {error && <p className="rounded-xl bg-red-100 px-4 py-3 text-lg font-semibold text-red-800">{error}</p>}
    </article>
  );
}
