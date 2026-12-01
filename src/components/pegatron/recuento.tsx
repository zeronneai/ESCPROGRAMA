"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useState } from "react";
import { hayInventarioPegatronAction, marcarArticuloPedidoAction } from "@/actions/pegatron";
import { toast } from "@/components/feedback-global";
import { Button } from "@/components/ui";
import type { FilaRecuento } from "@/lib/pegatron-recuento";
import { useOcupado } from "@/lib/use-ocupado";

const fmt = (n: number) => n.toLocaleString("es-MX", { maximumFractionDigits: 3 });
const fecha = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "");

export type InventarioPeg = Record<string, { existencia: number; um: string | null }>;

/** Tabla: cuanto se acumula de cada articulo por pedir. El comprador pone cuanto hay en inventario o lo marca pedido. */
export function RecuentoPegatron({ filas, comprador, linea, inventario }: { filas: FilaRecuento[]; comprador: boolean; linea: boolean; /** Existencia al momento por clave (corte de Microsip - lo vendido + lo recibido). */ inventario?: InventarioPeg | null }) {
  const router = useRouter();
  const { correr, es, alguno } = useOcupado();
  // Cuanto hay (lo escribe el comprador; si el sistema lo sabe, ya viene puesto).
  const [hay, setHay] = useState<Record<string, string>>({});
  const key = (f: FilaRecuento) => f.clave ?? f.articulo;

  const pedir = (f: FilaRecuento) =>
    correr(`${key(f)}:pedir`, async () => {
      const r = await marcarArticuloPedidoAction(f.lineas);
      if (!r.ok) return void toast(r.error, "error");
      toast(`Marcado como pedido: ${f.articulo}`, "success");
      router.refresh();
    });
  const surtir = (f: FilaRecuento, pide: number) =>
    correr(`${key(f)}:hay`, async () => {
      const v = Number(hay[key(f)] ?? "");
      if (!(v > 0)) return void toast(`Escribe cuántos hay de ${f.articulo}`, "error");
      const r = await hayInventarioPegatronAction(f.lineas, true, v);
      if (!r.ok) return void toast(r.error, "error");
      toast(r.falta > 0 ? `${f.articulo}: se surten ${fmt(r.surtido)} del inventario y faltan ${fmt(r.falta)} por pedir` : `${f.articulo}: se surte todo del inventario (${fmt(Math.min(v, pide))})`, "success");
      setHay((h) => ({ ...h, [key(f)]: "" }));
      router.refresh();
    });

  if (!filas.length) return <p className="rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm font-medium text-green-800">✓ No hay artículos por pedir en esta sección.</p>;
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-3 py-2 text-left">Artículo</th>
            <th className="px-3 py-2 text-right">Total por pedir</th>
            {inventario && <th className="px-3 py-2 text-right">En el sistema</th>}
            <th className="px-3 py-2 text-left">Órdenes</th>
            <th className="px-3 py-2 text-left">Entrega más próxima</th>
            {comprador && <th className="px-3 py-2 text-left">¿Cuántos hay?</th>}
            {comprador && <th className="px-3 py-2" />}
          </tr>
        </thead>
        <tbody>
          {filas.map((f) => {
            const k = key(f);
            const inv = f.clave && inventario ? inventario[f.clave] : undefined;
            const pide = f.cantidades.reduce((a, c) => a + c.total, 0);
            const unidad = f.cantidades[0]?.unidad ?? "";
            const valor = hay[k] ?? "";
            const n = Number(valor);
            const ocupadoAqui = es(`${k}:pedir`) || es(`${k}:hay`);
            return (
              <tr key={k} className={`border-t border-slate-100 align-top ${ocupadoAqui ? "bg-brand-50/40" : ""}`}>
                <td className="max-w-[340px] px-3 py-2">
                  <p className="font-medium text-slate-900">{f.articulo}</p>
                  {linea && !f.clave && <p className="text-[11px] text-amber-700">Sin clave ESC-: no se puede sumar en planeación</p>}
                  {f.apartado > 0 && <p className="text-[11px] font-semibold text-green-700">Ya hay {fmt(f.apartado)} {unidad.toLowerCase()} del inventario; esto es lo que falta</p>}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right font-bold tabular-nums text-brand-800">
                  {f.cantidades.map((c) => <span key={c.unidad} className="block">{fmt(c.total)} <span className="text-xs font-medium text-slate-500">{c.unidad}</span></span>)}
                </td>
                {inventario && (
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {inv ? (
                      <>
                        <span className={`font-bold ${inv.existencia >= pide ? "text-green-700" : inv.existencia > 0 ? "text-amber-700" : "text-red-700"}`}>{fmt(inv.existencia)}</span>
                        {inv.um && <span className="ml-1 text-xs text-slate-500">{inv.um.toLowerCase()}</span>}
                        <span className={`block text-[11px] font-semibold ${inv.existencia >= pide ? "text-green-700" : inv.existencia > 0 ? "text-amber-700" : "text-red-700"}`}>{inv.existencia >= pide ? "Sí alcanza" : inv.existencia > 0 ? "No alcanza todo" : "Sin existencia"}</span>
                      </>
                    ) : (
                      <span className="text-xs text-slate-400" title="No está en la planeación de compras: cuéntalo en el almacén">Contar en almacén</span>
                    )}
                  </td>
                )}
                <td className="px-3 py-2 text-xs">
                  {f.ocs.map((o) => <Link key={o.id} href={`/pedidos-pegatron/${o.id}`} className="mr-2 inline-block text-brand-700 underline">{o.po}</Link>)}
                </td>
                <td className="whitespace-nowrap px-3 py-2 tabular-nums">{fecha(f.entrega)}</td>
                {comprador && (
                  <td className="whitespace-nowrap px-3 py-2">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={valor}
                        placeholder={inv ? String(Math.max(0, Math.min(inv.existencia, pide))) : "0"}
                        onChange={(e) => setHay((h) => ({ ...h, [k]: e.target.value }))}
                        onKeyDown={(e) => { if (e.key === "Enter") void surtir(f, pide); }}
                        disabled={ocupadoAqui}
                        aria-label={`Cuántos hay de ${f.articulo}`}
                        className="w-20 rounded-md border border-slate-300 px-2 py-1.5 text-right text-sm"
                      />
                      <span className="text-xs text-slate-500">{unidad.toLowerCase()}</span>
                      {inv && !valor && inv.existencia > 0 && (
                        <button type="button" onClick={() => setHay((h) => ({ ...h, [k]: String(Math.min(inv.existencia, pide)) }))} className="text-[11px] text-brand-700 underline">usar {fmt(Math.min(inv.existencia, pide))}</button>
                      )}
                    </div>
                    {n > 0 && <p className={`mt-0.5 text-[11px] font-medium ${n >= pide ? "text-green-700" : "text-amber-700"}`}>{n >= pide ? "Alcanza: se surte todo" : `Faltan ${fmt(pide - n)} por pedir`}</p>}
                  </td>
                )}
                {comprador && (
                  <td className="px-3 py-2 text-right">
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button type="button" variant="secondary" loading={es(`${k}:hay`)} disabled={alguno && !es(`${k}:hay`)} onClick={() => void surtir(f, pide)} className="border-green-300 bg-green-50 text-green-800 hover:bg-green-100">
                        Hay en inventario
                      </Button>
                      <Button type="button" variant="secondary" loading={es(`${k}:pedir`)} disabled={alguno && !es(`${k}:pedir`)} onClick={() => void pedir(f)}>
                        {f.apartado > 0 ? "Ya pedí lo que falta" : "Ya lo pedí"}
                      </Button>
                    </div>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
