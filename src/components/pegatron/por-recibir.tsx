"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { recibirCompraPegatronAction } from "@/actions/pegatron";
import { toast } from "@/components/feedback-global";
import { Button } from "@/components/ui";
import { useOcupado } from "@/lib/use-ocupado";

export interface CompraPeg {
  id: string; clave: string | null; articulo: string; parte: string | null; cantidad: number; unidad: string | null;
  pedido_at: string; pedido_nombre: string | null; recibido_at: string | null; recibido_cantidad: number | null;
}

const fmt = (n: number) => n.toLocaleString("es-MX", { maximumFractionDigits: 3 });
const fecha = (iso: string) => new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
const dias = (iso: string) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));

/** Lo que el comprador ya pidio y falta recibir. Al marcar "Ya llego" se suma al inventario. */
export function PorRecibirPegatron({ compras, comprador }: { compras: CompraPeg[]; comprador: boolean }) {
  const router = useRouter();
  const { correr, es, alguno } = useOcupado();
  const [cant, setCant] = useState<Record<string, string>>({});
  const pendientes = compras.filter((c) => !c.recibido_at);
  const recibidas = compras.filter((c) => c.recibido_at);
  const hacer = (c: CompraPeg, accion: "recibir" | "deshacer" | "cancelar") =>
    correr(`${c.id}:${accion}`, async () => {
      const v = cant[c.id] === undefined || cant[c.id] === "" ? c.cantidad : Number(cant[c.id]);
      if (accion === "recibir" && !(v >= 0)) return void toast("Pon cuántos llegaron", "error");
      const r = await recibirCompraPegatronAction(c.id, accion, accion === "recibir" ? v : null);
      if (!r.ok) return void toast(r.error, "error");
      toast(accion === "recibir" ? `Llegó ${c.clave ?? c.articulo}: ${fmt(v)}${c.clave ? " sumados al inventario" : ""}` : accion === "cancelar" ? "Compra cancelada" : "Se deshizo la recepción", "success");
      router.refresh();
    });
  if (!compras.length) return null;
  return (
    <section className="space-y-2">
      <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
        Pedidos por recibir
        {pendientes.length > 0 && <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">{pendientes.length} pendiente{pendientes.length > 1 ? "s" : ""}</span>}
      </h2>
      <p className="text-xs text-slate-500">Lo que ya pediste. Cuando llegue, márcalo y hasta entonces se suma al inventario.</p>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-2 text-left">Artículo</th>
              <th className="px-3 py-2 text-right">Pedí</th>
              <th className="px-3 py-2 text-left">Cuándo</th>
              <th className="px-3 py-2 text-left">{comprador ? "¿Cuántos llegaron?" : "Estado"}</th>
              {comprador && <th className="px-3 py-2" />}
            </tr>
          </thead>
          <tbody>
            {[...pendientes, ...recibidas.slice(0, 8)].map((c) => {
              const ya = !!c.recibido_at;
              const d = dias(c.pedido_at);
              return (
                <tr key={c.id} className={`border-t border-slate-100 align-top ${ya ? "bg-green-50/50" : ""}`}>
                  <td className="max-w-[360px] px-3 py-2">
                    <p className="font-medium text-slate-900">{c.clave ? <span className="font-mono">{c.clave}</span> : c.articulo}</p>
                    <p className="text-[11px] text-slate-500">{c.clave ? c.articulo : "Sin código nuestro: no suma al inventario"}{c.parte ? ` · Parte Pegatron ${c.parte}` : ""}</p>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-bold tabular-nums">{fmt(c.cantidad)} <span className="text-xs font-medium text-slate-500">{(c.unidad ?? "").toLowerCase()}</span></td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-600">
                    {fecha(c.pedido_at)}{c.pedido_nombre ? ` · ${c.pedido_nombre}` : ""}
                    {!ya && <span className={`block font-semibold ${d >= 7 ? "text-red-700" : d >= 3 ? "text-amber-700" : "text-slate-500"}`}>{d === 0 ? "hoy" : `hace ${d} día${d > 1 ? "s" : ""}`}</span>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">
                    {ya ? (
                      <span className="rounded-full bg-green-100 px-2.5 py-1 text-xs font-semibold text-green-800">✓ Llegaron {fmt(c.recibido_cantidad ?? 0)} el {fecha(c.recibido_at!)}</span>
                    ) : comprador ? (
                      <input type="number" min={0} step="any" value={cant[c.id] ?? ""} placeholder={String(c.cantidad)} onChange={(e) => setCant((x) => ({ ...x, [c.id]: e.target.value }))} className="w-24 rounded-md border border-slate-300 px-2 py-1.5 text-right text-sm" aria-label={`Cuántos llegaron de ${c.clave ?? c.articulo}`} />
                    ) : (
                      <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">Falta que llegue</span>
                    )}
                  </td>
                  {comprador && (
                    <td className="px-3 py-2 text-right">
                      {ya ? (
                        <button type="button" disabled={alguno} onClick={() => void hacer(c, "deshacer")} className="text-xs text-slate-500 underline">{es(`${c.id}:deshacer`) ? "Deshaciendo..." : "Deshacer"}</button>
                      ) : (
                        <div className="flex flex-wrap justify-end gap-2">
                          <Button type="button" loading={es(`${c.id}:recibir`)} disabled={alguno && !es(`${c.id}:recibir`)} onClick={() => void hacer(c, "recibir")}>Ya llegó</Button>
                          <button type="button" disabled={alguno} onClick={() => void hacer(c, "cancelar")} className="text-xs text-slate-500 underline hover:text-red-600">{es(`${c.id}:cancelar`) ? "Cancelando..." : "Cancelar"}</button>
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
