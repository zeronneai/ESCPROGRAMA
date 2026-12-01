"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { money2 } from "@/lib/ventas";

type Pago = { id: string; fecha: string; monto: number; moneda: string; banco: string; descripcion: string };

/** Vendedor: ventana cuando la jefa de ventas le avisa que tiene pagos por identificar. Se quita al identificarlos. */
export function AvisoPagosVendedor({ uid }: { uid: string }) {
  const pathname = usePathname();
  const [pagos, setPagos] = useState<Pago[]>([]);
  const [cerrado, setCerrado] = useState(false);
  const clave = (l: Pago[]) => `esc-pagos-aviso-${l.map((p) => p.id).join(",")}`;

  useEffect(() => {
    void createClient()
      .from("conciliacion_movimientos")
      .select("id, fecha, monto, moneda, banco, descripcion")
      .eq("asignado_a", uid)
      .is("tomado_por", null)
      .order("fecha", { ascending: false })
      .limit(20)
      .then(({ data, error }) => {
        if (error) return;
        const l = ((data ?? []) as (Pago & { monto: string | number })[]).map((p) => ({ ...p, monto: Number(p.monto) }));
        setPagos(l);
        // "Más tarde" la esconde en esta sesion; vuelve a salir si le avisan otro pago.
        try {
          setCerrado(!!l.length && !!sessionStorage.getItem(clave(l)));
        } catch {
          setCerrado(false);
        }
      });
  }, [pathname, uid]);

  if (!pagos.length || cerrado || pathname.startsWith("/vendedor/conciliaciones")) return null;
  const despues = () => {
    try {
      sessionStorage.setItem(clave(pagos), "1");
    } catch {
      // sin almacenamiento
    }
    setCerrado(true);
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-violet-700">Conciliaciones</p>
          <h2 className="mt-1 text-lg font-bold">Tienes {pagos.length === 1 ? "un pago" : `${pagos.length} pagos`} por identificar</h2>
          <p className="mt-1 text-sm text-slate-600">La jefa de ventas revisó la relación de facturas y dice que {pagos.length === 1 ? "este pago es tuyo" : "estos pagos son tuyos"}. Identifícalos con tus facturas.</p>
        </div>
        <ul className="max-h-64 space-y-2 overflow-y-auto">
          {pagos.map((p) => (
            <li key={p.id} className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-sm">
              <p className="flex justify-between gap-2"><b>{money2(p.monto, p.moneda)}</b><span className="text-xs text-slate-500">{new Date(`${p.fecha}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" })} · {p.banco}</span></p>
              <p className="truncate text-xs text-slate-600">{p.descripcion}</p>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={despues} className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">Más tarde</button>
          <Link href="/vendedor/conciliaciones" onClick={() => setCerrado(true)} className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700">Identificar ahora</Link>
        </div>
      </div>
    </div>
  );
}
