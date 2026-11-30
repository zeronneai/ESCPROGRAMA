import Link from "next/link";
import { EmptyState, PageHeader } from "@/components/ui";
import { Planeador } from "@/components/planeacion/planeador";
import { requireBuyer } from "@/lib/auth/guards";
import { calcular, ESTADOS_OC, fechaCortaMx, fmtNum, notaFaltante, PARAMETROS_BASE, type ArticuloPlan, type PlanProveedor } from "@/lib/planeacion";
import { ProveedorSelect } from "@/components/planeacion/proveedor-select";
import { cargarPlaneacion, type OcLinea, type OcResumen } from "@/lib/planeacion-server";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const ESTADO_CLS: Record<string, string> = {
  borrador: "bg-slate-100 text-slate-700",
  enviada: "bg-brand-100 text-brand-800",
  proforma: "bg-violet-100 text-violet-800",
  embarcada: "bg-amber-100 text-amber-800",
  recibida: "bg-green-100 text-green-800",
  cancelada: "bg-red-100 text-red-700",
};

/** Planeacion de compras (solo comprador): venta real, existencia y propuesta de OC por proveedor. */
export default async function PlaneacionPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireBuyer();
  const sp = await searchParams;
  const supabase = await createClient();
  let datos;
  try {
    datos = await cargarPlaneacion(supabase);
  } catch (e) {
    return (
      <div className="space-y-4">
        <PageHeader title="Planeación de compras" />
        <EmptyState title="Falta la actualización de la base">
          Corre <code>0059_planeacion_compras.sql</code> y luego <code>cargas/planeacion_compras_inicial.sql</code> en el SQL Editor. ({String((e as Error).message).slice(0, 120)})
        </EmptyState>
      </div>
    );
  }
  const { proveedores, articulos, ocs, ocLineas, corte, hoy, ventasPortal, pedidosOtros } = datos;
  const nPedidos = articulos.reduce((n, a) => n + (a.pedidos?.lista.length ?? 0), 0) + pedidosOtros.length;
  if (!proveedores.length) {
    return (
      <div className="space-y-4">
        <PageHeader title="Planeación de compras" />
        <EmptyState title="Todavía no hay datos">Corre <code>cargas/planeacion_compras_inicial.sql</code> en el SQL Editor para cargar la existencia del kárdex, el historial y las OCs.</EmptyState>
      </div>
    );
  }
  const prov = proveedores.find((p) => p.id === sp.p) ?? null;
  const resumen = new Map(proveedores.map((p) => [p.id, { rojo: 0, amarillo: 0, n: 0, falta: 0, abiertas: 0, proxima: null as string | null }]));
  for (const o of ocs) {
    const r = resumen.get(o.proveedor_id);
    if (!r || o.estado === "recibida" || o.estado === "cancelada") continue;
    r.abiertas += 1;
    if (o.llegada_estimada && (!r.proxima || o.llegada_estimada < r.proxima)) r.proxima = o.llegada_estimada;
  }
  for (const a of articulos) {
    const p = proveedores.find((x) => x.id === a.proveedor_id);
    const r = resumen.get(a.proveedor_id);
    if (!p || !r) continue;
    const c = calcular(a, p, PARAMETROS_BASE, hoy);
    r.n += 1;
    if (c.semaforo === "rojo") r.rojo += 1;
    if (c.semaforo === "amarillo") r.amarillo += 1;
    if (notaFaltante(c, a.um)) r.falta += 1;
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Planeación de compras"
        subtitle={
          <>
            Existencia de Microsip al <b>{fechaCortaMx(corte)}</b>, menos lo vendido en el portal desde entonces ({fmtNum(ventasPortal)} renglones de venta), más lo recibido de las OCs.
            Solo para planear: no cambia el inventario de almacén.
          </>
        }
      />
      <Link href="/comprador/planeacion/inventario" className="inline-flex items-center gap-2 rounded-lg border border-brand-300 bg-white px-3 py-2 text-sm font-semibold text-brand-800 shadow-sm hover:bg-brand-50">
        Ver inventario por artículo (con buscador y las ventas que lo descontaron) →
      </Link>
      <div className="flex flex-wrap gap-2">
        <Link href="/comprador/planeacion/pedidos" className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold shadow-sm ${nPedidos ? "border-violet-300 bg-violet-50 text-violet-900 hover:bg-violet-100" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
          Pedidos de vendedores{nPedidos ? <span className="rounded-full bg-violet-600 px-2 text-xs text-white">{nPedidos}</span> : null}
          {pedidosOtros.length ? <span className="text-xs font-normal">({pedidosOtros.length} fuera del kárdex)</span> : null}
        </Link>
        <Link href="/comprador/planeacion/asistente" className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50">
          Asistente de compras (Claude) →
        </Link>
      </div>

      {!prov ? (
        <div className="space-y-6">
          {(["china", "usa"] as const).map((origen) => {
            const lista = proveedores.filter((p) => p.origen === origen);
            if (!lista.length) return null;
            const china = origen === "china";
            return (
              <section key={origen} className="space-y-2">
                <h2 className={`flex items-center gap-2 text-sm font-bold uppercase tracking-wide ${china ? "text-red-700" : "text-amber-700"}`}>
                  <span className={`h-3 w-3 rounded-sm ${china ? "bg-red-600" : "bg-amber-400"}`} />
                  {china ? "Socios estratégicos asiáticos" : "Proveedores americanos"}
                </h2>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {lista.map((p) => {
                    const r = resumen.get(p.id)!;
                    return (
                      <Link key={p.id} href={`/comprador/planeacion?p=${p.id}`} className={`group rounded-xl border-2 bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${china ? "border-red-200 hover:border-red-500" : "border-amber-200 hover:border-amber-400"}`}>
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-bold text-slate-900">{p.nombre.toUpperCase()}</p>
                          <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${china ? "bg-red-600 text-white" : "bg-amber-400 text-amber-950"}`}>{p.entrega_dias} días</span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500">{r.n} artículos · {r.abiertas} {r.abiertas === 1 ? "OC abierta" : "OCs abiertas"}{r.proxima ? ` · próxima llegada ${fechaCortaMx(r.proxima)}` : ""}</p>
                        <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
                          {r.rojo > 0 && <span className="rounded-full bg-red-100 px-2 py-0.5 font-semibold text-red-800">{r.rojo} se acaban</span>}
                          {r.amarillo > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">{r.amarillo} toca pedir</span>}
                          {r.falta > 0 && <span className="rounded-full bg-rose-50 px-2 py-0.5 font-semibold text-rose-700" title="Se dejaron de vender por falta de inventario">{r.falta} sin inventario</span>}
                          {!r.rojo && !r.amarillo && <span className="rounded-full bg-green-100 px-2 py-0.5 font-semibold text-green-800">Todo bien</span>}
                        </div>
                        <p className="mt-3 text-sm font-semibold text-brand-700 group-hover:underline">Entrar →</p>
                      </Link>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <ProveedorVista prov={prov} todos={proveedores} articulos={articulos} ocs={ocs} ocLineas={ocLineas} hoy={hoy} todas={!!sp.todas} />
      )}
    </div>
  );
}

function ProveedorVista({ prov, todos, articulos, ocs, ocLineas, hoy, todas }: { prov: PlanProveedor; todos: PlanProveedor[]; articulos: (ArticuloPlan & { proveedor_id: string })[]; ocs: OcResumen[]; ocLineas: OcLinea[]; hoy: string; todas: boolean }) {
  const china = prov.origen === "china";
  const mios = articulos.filter((a) => a.proveedor_id === prov.id);
  const ocsProv = ocs.filter((o) => o.proveedor_id === prov.id);
  const ids = new Set(ocsProv.map((o) => o.id));
  const lista = ocsProv.filter((o) => (todas ? true : o.estado !== "recibida" && o.estado !== "cancelada"));
  const cerradas = ocsProv.length - ocsProv.filter((o) => o.estado !== "recibida" && o.estado !== "cancelada").length;
  return (
    <div className="space-y-4">
      <div className={`flex flex-wrap items-center gap-3 rounded-xl border-l-8 bg-white p-4 shadow-sm ${china ? "border-red-600" : "border-amber-400"}`}>
        <Link href="/comprador/planeacion" className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50">← Proveedores</Link>
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-bold">{prov.nombre.toUpperCase()}</h2>
          <p className="text-xs text-slate-500">{china ? "Socio estratégico asiático" : "Proveedor americano"} · entrega {prov.entrega_dias} días{prov.contenedor_cbm ? ` · contenedor ${fmtNum(prov.contenedor_cbm)} CBM` : ""}{prov.tope_usd ? ` · tope $${fmtNum(prov.tope_usd)} por OC` : ""}</p>
        </div>
        <label className="text-xs text-slate-500">
          Cambiar a
          <ProveedorSelect actual={prov.id} opciones={todos.map((p) => ({ id: p.id, nombre: p.nombre.toUpperCase(), origen: p.origen }))} />
        </label>
      </div>

      <Planeador key={prov.id} prov={prov} articulos={mios} hoy={hoy} ocs={ocsProv} ocLineas={ocLineas.filter((l) => ids.has(l.oc_id))} />

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Todas las OCs de {prov.nombre}</h2>
          <Link className="text-sm text-brand-700 underline" href={`/comprador/planeacion?p=${prov.id}${todas ? "" : "&todas=1"}`}>
            {todas ? "Ver solo las abiertas" : `Ver también recibidas y canceladas (${cerradas})`}
          </Link>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-sm tabular-nums">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left">Folio</th><th className="px-3 py-2 text-left">Fecha</th><th className="px-3 py-2 text-left">Estado</th>
                <th className="px-3 py-2 text-left">Llegada estimada</th><th className="px-3 py-2 text-right">Artículos</th><th className="px-3 py-2 text-right">Piezas</th><th className="px-3 py-2 text-right">Importe</th>
              </tr>
            </thead>
            <tbody>
              {lista.map((o) => {
                const tarde = o.estado !== "recibida" && o.estado !== "cancelada" && o.llegada_estimada && o.llegada_estimada < hoy;
                return (
                  <tr key={o.id} className="border-t border-slate-100 hover:bg-brand-50/50">
                    <td className="px-3 py-2"><Link className="font-medium text-brand-700 underline" href={`/comprador/planeacion/oc/${o.id}`}>{o.folio}</Link></td>
                    <td className="px-3 py-2">{fechaCortaMx(o.fecha)}</td>
                    <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${ESTADO_CLS[o.estado]}`}>{ESTADOS_OC[o.estado]}</span></td>
                    <td className="px-3 py-2">
                      {o.estado === "recibida" ? `Llegó ${fechaCortaMx(o.recibida_fecha)}` : fechaCortaMx(o.llegada_estimada)}
                      {tarde && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Ya debió llegar, confirmar</span>}
                    </td>
                    <td className="px-3 py-2 text-right">{o.lineas}</td>
                    <td className="px-3 py-2 text-right">{fmtNum(o.piezas)}</td>
                    <td className="px-3 py-2 text-right">{o.importe ? `$${fmtNum(o.importe)}` : ""}</td>
                  </tr>
                );
              })}
              {!lista.length && <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-500">No hay OCs en esta vista.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
