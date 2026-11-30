"use client";

import { useRouter } from "next/navigation";
import { Fragment, useEffect, useMemo, useState, useTransition } from "react";
import { ajustesProveedorAction, borrarOcAction, crearOcAction, estadoOcAction, kardexAction, nuevaOcManualAction, ocCeldaAction, ocLlegadaAction, ocLlegoAction, type MovKardex } from "@/actions/planeacion";
import { toast } from "@/components/feedback-global";
import { Button, Spinner } from "@/components/ui";
import {
  calcular,
  ESTADOS_OC,
  fechaCortaMx,
  fmtNum,
  PARAMETROS_BASE,
  rellenarContenedor,
  SEMAFORO,
  notaFaltante,
  VENTANAS,
  type ArticuloPlan,
  type Calculo,
  type EstadoOc,
  type Parametros,
  type PlanProveedor,
  type Semaforo,
} from "@/lib/planeacion";
import type { OcLinea, OcResumen } from "@/lib/planeacion-server";
import { FRECUENCIA_CORTA } from "@/lib/pedidos";
import { GraficaArticulo, GraficaProveedor } from "./grafica";

const PILL: Record<Semaforo, string> = {
  rojo: "bg-red-100 text-red-800",
  amarillo: "bg-amber-100 text-amber-800",
  verde: "bg-green-100 text-green-800",
  gris: "bg-slate-100 text-slate-600",
};
const ORDEN: Record<Semaforo, number> = { rojo: 0, amarillo: 1, verde: 2, gris: 3 };
const ESTADO_CLS: Record<string, string> = {
  borrador: "bg-slate-200 text-slate-700",
  enviada: "bg-brand-100 text-brand-800",
  proforma: "bg-violet-100 text-violet-800",
  embarcada: "bg-amber-100 text-amber-800",
};

type Fila = { a: ArticuloPlan; c: Calculo; pedir: number };

export function Planeador({ prov, articulos, hoy, ocs = [], ocLineas = [] }: { prov: PlanProveedor; articulos: ArticuloPlan[]; hoy: string; ocs?: OcResumen[]; ocLineas?: OcLinea[] }) {
  const router = useRouter();
  const [p, setP] = useState<Parametros>(PARAMETROS_BASE);
  const [relleno, setRelleno] = useState(false);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [manual, setManual] = useState<Record<string, number>>({});
  const [buscar, setBuscar] = useState("");
  const [pend, start] = useTransition();
  const china = prov.origen === "china";

  // Columnas de OCs abiertas (como en el Excel), de la mas vieja a la mas nueva.
  const abiertas = useMemo(() => ocs.filter((o) => o.estado !== "recibida" && o.estado !== "cancelada").sort((x, y) => x.fecha.localeCompare(y.fecha) || x.folio.localeCompare(y.folio)), [ocs]);
  const celdas = useMemo(() => {
    const m = new Map<string, OcLinea>();
    for (const l of ocLineas) m.set(`${l.oc_id}|${l.clave}`, l);
    return m;
  }, [ocLineas]);

  const extra = useMemo(() => (relleno && china ? rellenarContenedor(articulos, prov, p, hoy) : {}), [relleno, china, articulos, prov, p, hoy]);
  const filas: Fila[] = useMemo(() => {
    const r = articulos.map((a) => {
      const c = calcular(a, prov, p, hoy, extra[a.clave] ?? 0);
      const pedir = manual[a.clave] ?? c.sugerido;
      return { a, c, pedir };
    });
    return r.sort((x, y) => ORDEN[x.c.semaforo] - ORDEN[y.c.semaforo] || x.c.mesesInv - y.c.mesesInv);
  }, [articulos, prov, p, hoy, extra, manual]);
  const q = buscar.trim().toLowerCase();
  const visibles = q ? filas.filter((f) => f.a.clave.toLowerCase().includes(q) || f.a.nombre.toLowerCase().includes(q)) : filas;

  const cbmDe = (a: ArticuloPlan, n: number) => (a.empaque && a.cbm_empaque ? (n / a.empaque) * a.cbm_empaque : 0);
  const totCbm = filas.reduce((s, f) => s + cbmDe(f.a, f.pedir), 0);
  const totUsd = filas.reduce((s, f) => s + f.pedir * (f.a.precio ?? 0), 0);
  const nPedir = filas.filter((f) => f.pedir > 0).length;
  const cuenta = (s: Semaforo) => filas.filter((f) => f.c.semaforo === s).length;
  const nFalta = filas.filter((f) => notaFaltante(f.c, f.a.um)).length;
  const tope = prov.tope_usd ?? 0;
  const nOcs = !china && tope && totUsd > tope ? Math.ceil(totUsd / tope) : 1;

  function generar() {
    const lineas = filas.filter((f) => f.pedir > 0).map((f) => ({ clave: f.a.clave, cantidad: f.pedir, precio: f.a.precio }));
    if (!lineas.length) return toast("No hay nada que pedir. Escribe una cantidad en la columna Pedir.", "error");
    // Americanos: si pasa el tope se parte en varias OCs (lo mas urgente primero).
    const grupos: typeof lineas[] = [];
    if (nOcs > 1) {
      let g: typeof lineas = [];
      let suma = 0;
      for (const l of lineas) {
        const imp = l.cantidad * (l.precio ?? 0);
        if (g.length && suma + imp > tope) {
          grupos.push(g);
          g = [];
          suma = 0;
        }
        g.push(l);
        suma += imp;
      }
      if (g.length) grupos.push(g);
    } else grupos.push(lineas);
    start(async () => {
      const creadas: { id: string; folio: string }[] = [];
      for (const g of grupos) {
        const r = await crearOcAction(prov.id, g);
        if (!r.ok) return toast(r.error, "error");
        creadas.push({ id: r.id, folio: r.folio });
      }
      toast(creadas.length > 1 ? `Listo: ${creadas.map((c) => c.folio).join(", ")} en borrador. Ya salen como columnas en la tabla.` : `OC ${creadas[0].folio} creada en borrador. Ya sale como columna en la tabla.`, "success");
      setManual({});
      setRelleno(false);
      router.refresh();
    });
  }

  const num = (v: string, d: number) => (v === "" || isNaN(Number(v)) ? d : Number(v));
  const seg = p.seguridad ?? 2;
  const nCols = 9 + abiertas.length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-col gap-1 text-xs text-slate-600">
          Salidas de los últimos
          <div className="flex overflow-hidden rounded-lg border border-slate-300" role="group" aria-label="Meses de salidas">
            {VENTANAS.map((v) => (
              <button key={v} type="button" onClick={() => setP({ ...p, ventana: v })} className={`px-3 py-1.5 text-sm font-semibold ${p.ventana === v ? "bg-brand-600 text-white" : "bg-white text-slate-700 hover:bg-slate-50"}`}>
                {v} meses
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-1 text-xs text-slate-600">
          Inventario de seguridad
          <div className="flex overflow-hidden rounded-lg border border-slate-300" role="group" aria-label="Meses de seguridad">
            {[0, 1, 2, 3, 4].map((v) => (
              <button key={v} type="button" onClick={() => setP({ ...p, seguridad: v })} className={`px-2.5 py-1.5 text-sm font-semibold ${seg === v ? "bg-brand-600 text-white" : "bg-white text-slate-700 hover:bg-slate-50"}`}>
                {v}
              </button>
            ))}
            <span className="flex items-center bg-slate-50 px-2 text-xs text-slate-500">meses</span>
          </div>
        </div>
        <label className="flex flex-col gap-1 text-xs text-slate-600">
          Crecimiento %
          <input type="number" min={0} max={100} className="w-20 rounded-md border border-slate-300 px-2 py-1.5 text-sm" value={Math.round(p.crecimiento * 100)} onChange={(e) => setP({ ...p, crecimiento: num(e.target.value, 0) / 100 })} />
        </label>
        <div className="flex flex-col gap-1 pb-0.5 text-sm text-slate-700">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={p.traspasos} onChange={(e) => setP({ ...p, traspasos: e.target.checked })} />
            Contar traspasos como salida
          </label>
          <label className="flex items-center gap-2" title="Pedidos semanales, mensuales o anuales de los vendedores">
            <input type="checkbox" checked={p.pedidos !== false} onChange={(e) => setP({ ...p, pedidos: e.target.checked })} />
            Sumar pedidos de vendedores
          </label>
        </div>
        <p className="ml-auto max-w-sm text-xs text-slate-500">
          Se pide cuando lo que hay más lo que viene no alcanza para los {prov.entrega_dias} días de entrega más {seg} {seg === 1 ? "mes" : "meses"} de seguridad.
          {china ? " La orden llega completa." : prov.recibe_parcial ? " Puede llegar por partes." : ""}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          [cuenta("rojo"), "Se acaban antes de que llegue un pedido", "text-red-700"],
          [cuenta("amarillo"), "Ya toca pedir", "text-amber-700"],
          [nFalta, "Se dejaron de vender por falta de inventario", nFalta ? "text-red-700" : "text-slate-900"],
          [nPedir, "Artículos a pedir", "text-slate-900"],
          [china ? `${fmtNum(totCbm, 1)} CBM` : `$${fmtNum(totUsd)}`, china ? "Volumen a pedir" : "Importe a pedir (USD)", "text-slate-900"],
          [china ? `$${fmtNum(totUsd)}` : nOcs > 1 ? `${nOcs} OCs` : "1 OC", china ? "Importe (USD)" : tope ? `Tope $${fmtNum(tope)} por OC` : "OC", "text-slate-900"],
        ].map(([a, b, cls], i) => (
          <div key={i} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
            <p className={`text-xl font-semibold tabular-nums ${cls}`}>{a}</p>
            <p className="text-xs text-slate-500">{b}</p>
          </div>
        ))}
      </div>

      <details className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm" open>
        <summary className="cursor-pointer text-sm font-semibold">Salidas e inventario de {prov.nombre} por mes</summary>
        <div className="mt-3"><GraficaProveedor articulos={articulos} p={p} /></div>
      </details>

      {china && prov.contenedor_cbm ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">Contenedor: {fmtNum(totCbm, 1)} de {fmtNum(prov.contenedor_cbm)} CBM ({fmtNum(Math.min(100, (totCbm / prov.contenedor_cbm) * 100))}%)</p>
            <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-brand-600" style={{ width: `${Math.min(100, (totCbm / prov.contenedor_cbm) * 100)}%` }} /></div>
            <p className="mt-1 text-xs text-slate-500">{relleno ? "Agregué cajas a lo que se acaba primero hasta llenar el contenedor." : "Solo lo necesario. Usa el botón para mandar el contenedor lleno."}</p>
          </div>
          <Button type="button" variant="secondary" onClick={() => { setManual({}); setRelleno(!relleno); }}>{relleno ? "Quitar relleno" : "Llenar contenedor"}</Button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar artículo..." className="w-64 rounded-lg border border-slate-300 px-3 py-1.5 text-sm" aria-label="Buscar artículo" />
        <p className="text-xs text-slate-500">Escribe en las columnas de las OCs para cambiar cantidades (0 = quitar). Con ✓ marcas que ya llegó. Toca un artículo para ver su gráfica y su kárdex.</p>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-sm tabular-nums">
          <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
            <tr>
              <th className="sticky left-0 z-10 bg-slate-50 px-3 py-2 text-left">Artículo</th>
              <th className="px-3 py-2 text-right">Existencia</th>
              <th className="px-3 py-2 text-right" title="Promedio de salidas por mes en los meses elegidos">Salidas/mes</th>
              <th className="px-3 py-2 text-right">Meses inv.</th>
              {abiertas.map((o) => <CabezaOc key={o.id} o={o} hoy={hoy} />)}
              <th className="px-2 py-2 text-center align-top"><NuevaOc prov={prov} hoy={hoy} /></th>
              <th className="px-3 py-2 text-right">En camino</th>
              <th className="px-3 py-2 text-right">Pedir</th>
              <th className="px-3 py-2 text-right">{china ? "CBM" : "Importe"}</th>
            </tr>
          </thead>
          <tbody>
            {visibles.map(({ a, c, pedir }) => {
              const ab = abierto === a.clave;
              const nota = notaFaltante(c, a.um);
              const dif = c.simple > 0 ? c.real / c.simple - 1 : 0;
              return (
                <Fragment key={a.clave}>
                  <tr className={`border-t border-slate-100 ${ab ? "bg-brand-50/60" : "hover:bg-slate-50"}`}>
                    <td className={`sticky left-0 z-10 min-w-[300px] max-w-[420px] cursor-pointer px-3 py-2 ${ab ? "bg-brand-50" : "bg-white"}`} onClick={() => setAbierto(ab ? null : a.clave)}>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${PILL[c.semaforo]}`}>{SEMAFORO[c.semaforo]}</span>
                        <span className="whitespace-nowrap font-medium text-brand-800 underline decoration-dotted underline-offset-2">{a.clave}</span>
                      </div>
                      <p className="line-clamp-2 text-xs text-slate-500">{a.nombre}</p>
                      {nota && <p className="mt-0.5 text-[11px] font-semibold text-red-700">⚠ {nota}</p>}
                      {a.pedidos && (
                        <p className="mt-0.5 text-[11px] font-semibold text-violet-700" title={a.pedidos.lista.map((x) => `${x.vendedor}: ${fmtNum(x.cantidad)} ${x.frecuencia}${x.cliente ? ` (${x.cliente})` : ""}`).join("\n")}>
                          Pedido de vendedor:{a.pedidos.unica ? ` ${fmtNum(a.pedidos.unica)} única` : ""}{a.pedidos.unica && a.pedidos.mensual ? " ·" : ""}{a.pedidos.mensual ? ` +${fmtNum(a.pedidos.mensual, 1)}/mes` : ""}
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <b>{fmtNum(a.existencia)}</b>
                      {a.ventas_portal > 0 && <span className="block text-[11px] text-slate-500" title="Vendido en el portal desde el corte de Microsip">−{fmtNum(a.ventas_portal)} vendido</span>}
                      {a.pegatron?.cantidad ? <span className="block text-[11px] font-semibold text-orange-700" title={`Pedidos Pegatron: ${a.pegatron.pos.join(", ")}`}>−{fmtNum(a.pegatron.cantidad)} Pegatron</span> : null}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {fmtNum(c.simple, 1)}
                      {dif > 0.05 && <span className={`block text-[11px] ${dif > 0.15 ? "font-semibold text-red-700" : "text-slate-500"}`} title="Lo que se vende en los días que sí hubo inventario">real {fmtNum(c.real, 1)}</span>}
                    </td>
                    <td className={`px-3 py-2 text-right ${c.semaforo === "rojo" ? "font-semibold text-red-700" : ""}`}>{isFinite(c.mesesInv) ? fmtNum(c.mesesInv, 1) : ""}</td>
                    {abiertas.map((o) => <CeldaOc key={o.id} oc={o} clave={a.clave} l={celdas.get(`${o.id}|${a.clave}`)} />)}
                    <td className="bg-slate-50/60" />
                    <td className="px-3 py-2 text-right">{c.transito ? fmtNum(c.transito) : ""}</td>
                    <td className="px-3 py-2 text-right">
                      <input
                        type="number"
                        min={0}
                        step={a.empaque && a.empaque > 1 ? a.empaque : 1}
                        aria-label={`Cantidad a pedir de ${a.clave}`}
                        className={`w-24 rounded-md border px-2 py-1 text-right text-sm ${pedir ? "border-brand-300 bg-brand-50 font-semibold text-brand-800" : "border-slate-200"}`}
                        value={pedir || ""}
                        placeholder="0"
                        onChange={(e) => setManual({ ...manual, [a.clave]: Math.max(0, Number(e.target.value) || 0) })}
                      />
                      {pedir > 0 && a.empaque && a.empaque > 1 && <span className="block text-[11px] text-slate-500">{fmtNum(pedir / a.empaque, 1)} cajas</span>}
                    </td>
                    <td className="px-3 py-2 text-right">{china ? (cbmDe(a, pedir) ? fmtNum(cbmDe(a, pedir), 2) : "") : pedir && a.precio ? `$${fmtNum(pedir * a.precio)}` : ""}</td>
                  </tr>
                  {ab && (
                    <tr className="border-t border-slate-100 bg-slate-50/70">
                      <td colSpan={nCols} className="px-3 py-3">
                        <Detalle a={a} c={c} prov={prov} p={p} hoy={hoy} pedir={pedir} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {!visibles.length && <tr><td colSpan={nCols} className="px-3 py-8 text-center text-slate-500">{q ? "Ningún artículo coincide." : "Este proveedor no tiene artículos cargados."}</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="sticky bottom-2 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-200 bg-brand-50 p-4 shadow-md">
        <p className="max-w-2xl text-sm text-brand-900">
          {nPedir ? `Se va a generar ${nOcs > 1 ? `${nOcs} OCs en borrador (tope de $${fmtNum(tope)} cada una)` : "una OC en borrador"} con ${nPedir} artículos${china ? ` (${fmtNum(totCbm, 1)} CBM)` : ""} por $${fmtNum(totUsd)} USD. Sale como columna en la tabla y la puedes seguir ajustando.` : "Escribe o ajusta las cantidades en la columna Pedir y genera la OC."}
        </p>
        <Button type="button" onClick={generar} loading={pend} disabled={!nPedir}>Generar OC</Button>
      </div>

      <AjustesProveedor prov={prov} />
    </div>
  );
}

/** Cabecera de una OC abierta: folio, estado, llegada y acciones. */
function CabezaOc({ o, hoy }: { o: OcResumen; hoy: string }) {
  const router = useRouter();
  const [pend, start] = useTransition();
  const [seguro, setSeguro] = useState<"llego" | "quitar" | null>(null);
  const tarde = o.llegada_estimada && o.llegada_estimada < hoy;
  const correr = (fn: () => Promise<{ ok: boolean; error?: string }>, ok: string) =>
    start(async () => {
      const r = await fn();
      setSeguro(null);
      if (!r.ok) return toast(r.error ?? "No se pudo", "error");
      toast(ok, "success");
      router.refresh();
    });
  return (
    <th className="min-w-[118px] border-l border-slate-200 bg-slate-100/70 px-2 py-2 text-center align-top normal-case tracking-normal">
      <a href={`/comprador/planeacion/oc/${o.id}`} className="block text-xs font-bold text-brand-700 underline">{o.folio}</a>
      <span className={`mt-0.5 inline-block rounded-full px-1.5 text-[10px] font-semibold ${ESTADO_CLS[o.estado] ?? ""}`}>{ESTADOS_OC[o.estado as EstadoOc]}</span>
      <label className={`mt-1 block text-[10px] font-normal ${tarde ? "font-semibold text-amber-700" : "text-slate-500"}`} title="Llegada estimada">
        Llega
        <input
          type="date"
          defaultValue={o.llegada_estimada ?? ""}
          className="mt-0.5 w-full rounded border border-slate-200 bg-white px-1 py-0.5 text-[11px] text-slate-700"
          onChange={(e) => correr(() => ocLlegadaAction(o.id, e.target.value || null), "Llegada estimada guardada")}
        />
      </label>
      <div className="mt-1 flex justify-center gap-1">
        {seguro ? (
          <>
            <button type="button" disabled={pend} className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-semibold text-white" onClick={() => (seguro === "llego" ? correr(() => estadoOcAction(o.id, "recibida"), `${o.folio} recibida completa`) : correr(() => (o.estado === "borrador" ? borrarOcAction(o.id) : estadoOcAction(o.id, "cancelada")), o.estado === "borrador" ? "OC borrada" : "OC cancelada"))}>
              {pend ? "..." : "Sí"}
            </button>
            <button type="button" className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px]" onClick={() => setSeguro(null)}>No</button>
          </>
        ) : (
          <>
            {o.estado !== "borrador" && <button type="button" title="Ya llegó toda la OC" className="rounded border border-green-300 bg-green-50 px-1.5 py-0.5 text-[10px] font-semibold text-green-800 hover:bg-green-100" onClick={() => setSeguro("llego")}>Llegó todo</button>}
            {o.estado === "borrador" && <button type="button" title="Ya se le mandó al proveedor" className="rounded border border-brand-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-brand-800 hover:bg-brand-50" onClick={() => correr(() => estadoOcAction(o.id, "enviada"), `${o.folio} marcada como enviada`)}>Enviada</button>}
            <button type="button" title={o.estado === "borrador" ? "Borrar esta OC" : "Cancelar esta OC"} className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] text-red-700 hover:bg-red-50" onClick={() => setSeguro("quitar")}>✕</button>
          </>
        )}
      </div>
      {seguro && <p className="mt-0.5 text-[10px] font-normal text-slate-600">{seguro === "llego" ? "¿Llegó completa?" : o.estado === "borrador" ? "¿Borrar la OC?" : "¿Cancelar la OC?"}</p>}
    </th>
  );
}

/** Una celda OC x articulo: cantidad editable y ✓ de que ya llego. */
function CeldaOc({ oc, clave, l }: { oc: OcResumen; clave: string; l?: OcLinea }) {
  const router = useRouter();
  const total = l ? (l.cantidad_proforma ?? l.cantidad) : 0;
  const llego = !!l && l.recibido >= total && total > 0;
  const parcial = !!l && l.recibido > 0 && !llego;
  const [v, setV] = useState(total ? String(total) : "");
  const [pend, start] = useTransition();
  useEffect(() => setV(total ? String(total) : ""), [total]);
  function guardar() {
    const n = v.trim() === "" ? 0 : Number(v);
    if (isNaN(n) || n < 0) return setV(total ? String(total) : "");
    if (n === total) return;
    start(async () => {
      const r = await ocCeldaAction(oc.id, clave, n);
      if (!r.ok) {
        setV(total ? String(total) : "");
        return toast(r.error, "error");
      }
      router.refresh();
    });
  }
  function marcar() {
    start(async () => {
      const r = await ocLlegoAction(oc.id, clave, !llego);
      if (!r.ok) return toast(r.error, "error");
      toast(llego ? `${clave}: se quitó lo recibido` : `${clave}: llegó (${oc.folio})`, "success");
      router.refresh();
    });
  }
  return (
    <td className={`border-l border-slate-100 px-1.5 py-1.5 text-right ${llego ? "bg-green-50" : parcial ? "bg-amber-50" : ""}`}>
      <div className="flex items-center justify-end gap-1">
        <input
          type="number"
          min={0}
          aria-label={`${clave} en ${oc.folio}`}
          disabled={pend || llego}
          className={`w-[72px] rounded border px-1.5 py-0.5 text-right text-sm ${llego ? "border-green-200 bg-green-50 text-green-800 line-through decoration-green-600/60" : v ? "border-slate-300 font-semibold" : "border-transparent bg-transparent hover:border-slate-200"}`}
          value={v}
          placeholder=""
          onChange={(e) => setV(e.target.value)}
          onBlur={guardar}
          onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
        />
        {l ? (
          <button type="button" onClick={marcar} disabled={pend} title={llego ? `Llegó${l.recibido_fecha ? ` el ${fechaCortaMx(l.recibido_fecha)}` : ""}. Toca para quitar.` : "Marcar que ya llegó"} className={`h-5 w-5 shrink-0 rounded text-[11px] font-bold ${llego ? "bg-green-600 text-white" : "border border-slate-300 text-slate-400 hover:border-green-500 hover:text-green-700"}`}>
            {pend ? "·" : "✓"}
          </button>
        ) : <span className="w-5 shrink-0" />}
      </div>
      {parcial && <span className="block text-[10px] text-amber-800">llegaron {fmtNum(l!.recibido)}</span>}
    </td>
  );
}

/** Agregar una OC a mano: queda como columna vacia para escribirle las cantidades. */
function NuevaOc({ prov, hoy }: { prov: PlanProveedor; hoy: string }) {
  const router = useRouter();
  const [abre, setAbre] = useState(false);
  const [f, setF] = useState({ folio: "", fecha: hoy, estado: "enviada" as "borrador" | "enviada" | "proforma" | "embarcada" });
  const [pend, start] = useTransition();
  if (!abre) {
    return <button type="button" onClick={() => setAbre(true)} className="whitespace-nowrap rounded-lg border border-dashed border-brand-400 bg-white px-2 py-1.5 text-xs font-semibold normal-case tracking-normal text-brand-700 hover:bg-brand-50">+ Agregar OC</button>;
  }
  return (
    <div className="w-44 space-y-1.5 rounded-lg border border-brand-200 bg-white p-2 text-left text-[11px] font-normal normal-case tracking-normal text-slate-600 shadow">
      <label className="block">Folio <span className="text-slate-400">(vacío = automático)</span>
        <input className="mt-0.5 w-full rounded border border-slate-300 px-1.5 py-1 text-xs uppercase" value={f.folio} onChange={(e) => setF({ ...f, folio: e.target.value })} placeholder={`26${prov.codigo ?? "XXX"}${hoy.slice(5, 7)}${hoy.slice(8, 10)}`} />
      </label>
      <label className="block">Fecha de la OC
        <input type="date" className="mt-0.5 w-full rounded border border-slate-300 px-1.5 py-1 text-xs" value={f.fecha} onChange={(e) => setF({ ...f, fecha: e.target.value })} />
      </label>
      <label className="block">Estado
        <select className="mt-0.5 w-full rounded border border-slate-300 px-1.5 py-1 text-xs" value={f.estado} onChange={(e) => setF({ ...f, estado: e.target.value as typeof f.estado })}>
          <option value="borrador">Borrador</option>
          <option value="enviada">Enviada al proveedor</option>
          <option value="proforma">Con proforma</option>
          <option value="embarcada">Embarcada</option>
        </select>
      </label>
      <div className="flex gap-1">
        <Button
          type="button"
          className="flex-1 px-2 py-1 text-xs"
          loading={pend}
          onClick={() =>
            start(async () => {
              const r = await nuevaOcManualAction(prov.id, { folio: f.folio, fecha: f.fecha, estado: f.estado });
              if (!r.ok) return toast(r.error, "error");
              toast(`OC ${r.folio} agregada: escribe las cantidades en su columna.`, "success");
              setAbre(false);
              setF({ ...f, folio: "" });
              router.refresh();
            })
          }
        >
          Agregar
        </Button>
        <button type="button" className="rounded border border-slate-300 px-2 text-xs" onClick={() => setAbre(false)}>✕</button>
      </div>
    </div>
  );
}

/** Kardex del articulo (Microsip + lo del portal despues del corte). */
function Kardex({ clave, um }: { clave: string; um: string | null }) {
  const [movs, setMovs] = useState<MovKardex[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ver, setVer] = useState(40);
  const [filtro, setFiltro] = useState<"todo" | "salidas" | "entradas">("todo");
  useEffect(() => {
    let vivo = true;
    kardexAction(clave).then((r) => {
      if (!vivo) return;
      if (r.ok) setMovs(r.movs);
      else setErr(r.error);
    });
    return () => { vivo = false; };
  }, [clave]);
  if (err) return <p className="rounded bg-amber-50 px-3 py-2 text-sm text-amber-800">{err}</p>;
  if (!movs) return <p className="flex items-center gap-2 text-sm text-slate-500"><Spinner className="h-4 w-4" /> Cargando kárdex...</p>;
  const lista = movs.filter((m) => (filtro === "todo" ? true : filtro === "salidas" ? m.salida > 0 : m.entrada > 0));
  return (
    <div className="rounded-lg border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2">
        <p className="text-sm font-semibold">Kárdex de {clave}{um ? <span className="font-normal text-slate-500"> · {um.toLowerCase()}</span> : null}</p>
        <div className="flex overflow-hidden rounded-md border border-slate-300 text-xs">
          {(["todo", "salidas", "entradas"] as const).map((k) => (
            <button key={k} type="button" onClick={() => setFiltro(k)} className={`px-2 py-1 ${filtro === k ? "bg-slate-800 text-white" : "bg-white hover:bg-slate-50"}`}>{k === "todo" ? "Todo" : k === "salidas" ? "Salidas" : "Entradas"}</button>
          ))}
        </div>
      </div>
      {lista.length ? (
        <div className="max-h-80 overflow-y-auto">
          <table className="w-full text-xs tabular-nums">
            <thead className="sticky top-0 bg-slate-50 text-[10px] uppercase text-slate-500">
              <tr><th className="px-3 py-1.5 text-left">Fecha</th><th className="px-3 py-1.5 text-left">Movimiento</th><th className="px-3 py-1.5 text-left">Folio</th><th className="px-3 py-1.5 text-right">Entrada</th><th className="px-3 py-1.5 text-right">Salida</th><th className="px-3 py-1.5 text-right">Existencia</th></tr>
            </thead>
            <tbody>
              {lista.slice(0, ver).map((m, i) => (
                <tr key={i} className={`border-t border-slate-100 ${m.portal ? "bg-brand-50/60" : ""}`}>
                  <td className="px-3 py-1">{fechaCortaMx(m.fecha)}</td>
                  <td className="px-3 py-1">{m.concepto}</td>
                  <td className="px-3 py-1 text-slate-500">{m.folio ?? ""}</td>
                  <td className="px-3 py-1 text-right text-green-700">{m.entrada ? `+${fmtNum(m.entrada, 2)}` : ""}</td>
                  <td className="px-3 py-1 text-right text-red-700">{m.salida ? `−${fmtNum(m.salida, 2)}` : ""}</td>
                  <td className="px-3 py-1 text-right font-semibold">{m.existencia != null ? fmtNum(m.existencia, 2) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {lista.length > ver && <button type="button" onClick={() => setVer(ver + 100)} className="w-full border-t border-slate-100 py-1.5 text-xs font-medium text-brand-700 hover:bg-slate-50">Ver más ({lista.length - ver})</button>}
        </div>
      ) : <p className="px-3 py-3 text-sm text-slate-500">Sin movimientos.</p>}
      <p className="border-t border-slate-100 px-3 py-1.5 text-[11px] text-slate-500">En azul: lo vendido o recibido en el portal después del corte de Microsip.</p>
    </div>
  );
}

function Detalle({ a, c, prov, p, hoy, pedir }: { a: ArticuloPlan; c: Calculo; prov: PlanProveedor; p: Parametros; hoy: string; pedir: number }) {
  const fila = (k: string, v: string) => (
    <div className="flex justify-between gap-3 border-b border-dashed border-slate-200 py-1"><span className="text-slate-600">{k}</span><b className="tabular-nums">{v}</b></div>
  );
  const um = a.um ? ` ${a.um.toLowerCase()}` : "";
  const nota = notaFaltante(c, a.um);
  return (
    <div className="space-y-3">
    {nota && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-800">⚠ {nota} Se planea con la venta de los días que sí hubo inventario ({fmtNum(c.real, 1)}/mes en lugar de {fmtNum(c.simple, 1)}).</p>}
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-3">
        <GraficaArticulo a={a} c={c} prov={prov} p={p} hoy={hoy} pedir={pedir} />
        <Kardex clave={a.clave} um={a.um} />
      </div>
      <div className="text-sm">
        {fila("Existencia Microsip al corte", fmtNum(a.existencia_corte) + um)}
        {a.ventas_portal > 0 && fila("Vendido en el portal desde el corte", `−${fmtNum(a.ventas_portal)}`)}
        {a.recibido_post > 0 && fila("Recibido de OCs desde el corte", `+${fmtNum(a.recibido_post)}`)}
        {fila("Existencia para planear", fmtNum(a.existencia))}
        {a.pegatron?.cantidad ? fila(`Pegatron de línea por pedir (${a.pegatron.pos.join(", ")})`, `−${fmtNum(a.pegatron.cantidad)}`) : null}
        {a.pedidos?.unica ? fila("Pedidos especiales de vendedores (se apartan)", `−${fmtNum(a.pedidos.unica)}`) : null}
        {a.pedidos?.lista.map((x) => (
          <div key={x.id} className="flex justify-between gap-3 py-0.5 pl-3 text-xs text-violet-800">
            <span>{x.vendedor}{x.cliente ? ` · ${x.cliente}` : ""}</span>
            <span>{fmtNum(x.cantidad)} · {FRECUENCIA_CORTA[x.frecuencia]}</span>
          </div>
        ))}
        {fila("En camino", fmtNum(c.transito))}
        {a.llegadas.map((l) => (
          <div key={l.oc_id} className="flex justify-between gap-3 py-0.5 pl-3 text-xs text-slate-500">
            <a href={`/comprador/planeacion/oc/${l.oc_id}`} className="text-brand-700 underline" onClick={(e) => e.stopPropagation()}>{l.folio}</a>
            <span>{fmtNum(l.cantidad)} · llega {fechaCortaMx(l.fecha)}{l.fecha < hoy ? " (ya debió llegar)" : ""}</span>
          </div>
        ))}
        {a.pedido_tipico ? fila("Pedido normal (3 de cada 4 son de esto o menos)", fmtNum(a.pedido_tipico) + um) : null}
        {fila("Días en cero", `${fmtNum(c.sinStock * 100)}%`)}
        {fila("Días sin stock suficiente para un pedido normal", `${fmtNum(c.bajoStock * 100)}%`)}
        {fila(`Salidas por mes (últimos ${p.ventana} meses)`, `${fmtNum(c.simple, 1)}/mes`)}
        {fila(`Seguridad`, `${p.seguridad ?? 2} meses = ${fmtNum(c.plan * (p.seguridad ?? 2))}`)}
        {fila("Venta real (solo días con stock suficiente)", `${fmtNum(c.real, 1)}/mes`)}
        {c.extraVend ? fila("Pedidos recurrentes de vendedores", `+${fmtNum(c.extraVend, 1)}/mes`) : null}
        {fila(`Demanda para planear (+${fmtNum(p.crecimiento * 100)}%${c.extraVend ? " + vendedores" : ""})`, `${fmtNum(c.plan, 1)}/mes`)}
        {fila("Punto de pedido", fmtNum(c.reorden))}
        {fila("Objetivo", fmtNum(c.objetivo))}
        {a.empaque && a.empaque > 1 ? fila("Empaque", `${fmtNum(a.empaque)} por caja`) : null}
        {fila("Se acaba aprox.", c.agota ? fechaCortaMx(c.agota) : "No en 2 años")}
        {fila("Si pides hoy llega aprox.", fechaCortaMx(new Date(Date.parse(`${hoy}T12:00:00Z`) + prov.entrega_dias * 864e5).toISOString()))}
        {a.precio ? fila("Precio", `$${fmtNum(a.precio, 2)}`) : null}
        {c.pocosDatos && <p className="mt-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">Pocos días con existencia en la ventana: la venta real puede no ser confiable.</p>}
      </div>
    </div>
  </div>
  );
}

function AjustesProveedor({ prov }: { prov: PlanProveedor }) {
  const router = useRouter();
  const [pend, start] = useTransition();
  const [v, setV] = useState({
    codigo: prov.codigo ?? "",
    entrega_dias: String(prov.entrega_dias),
    recibe_parcial: prov.recibe_parcial,
    tope_usd: prov.tope_usd != null ? String(prov.tope_usd) : "",
    contenedor_cbm: prov.contenedor_cbm != null ? String(prov.contenedor_cbm) : "",
    base_meses: String(prov.base_meses),
    objetivo_meses: String(prov.objetivo_meses),
    punto_meses: String(prov.punto_meses),
    cobertura_meses: String(prov.cobertura_meses),
    razon_social: prov.razon_social ?? "",
    contacto: prov.contacto ?? "",
    enviar_a: prov.enviar_a ?? "",
  });
  const china = prov.origen === "china";
  const campo = (k: keyof typeof v, label: string, extra?: string) => (
    <label className="flex flex-col gap-1 text-xs text-slate-600">
      {label}
      <input className="w-28 rounded-md border border-slate-300 px-2 py-1.5 text-sm" value={String(v[k])} onChange={(e) => setV({ ...v, [k]: e.target.value })} inputMode={k === "codigo" ? "text" : "decimal"} placeholder={extra} />
    </label>
  );
  function guardar() {
    const n = (s: string) => (s.trim() === "" ? null : Number(s));
    start(async () => {
      const r = await ajustesProveedorAction(prov.id, {
        codigo: v.codigo.trim() ? v.codigo.trim().toUpperCase() : null,
        entrega_dias: Number(v.entrega_dias),
        recibe_parcial: v.recibe_parcial,
        tope_usd: n(v.tope_usd),
        contenedor_cbm: n(v.contenedor_cbm),
        base_meses: Number(v.base_meses),
        objetivo_meses: Number(v.objetivo_meses),
        punto_meses: Number(v.punto_meses),
        cobertura_meses: Number(v.cobertura_meses),
        razon_social: v.razon_social,
        contacto: v.contacto,
        enviar_a: v.enviar_a,
      });
      if (!r.ok) return toast(r.error, "error");
      toast("Ajustes guardados", "success");
      router.refresh();
    });
  }
  return (
    <details className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <summary className="cursor-pointer text-sm font-semibold">Ajustes de {prov.nombre}</summary>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        {campo("codigo", "Siglas del folio", "Ej. JGH")}
        {campo("entrega_dias", "Entrega (días)")}
        {china ? (
          <>
            {campo("punto_meses", "Pedir al bajar de (meses)")}
            {campo("cobertura_meses", "Cobertura (meses)")}
            {campo("contenedor_cbm", "Contenedor (CBM)")}
          </>
        ) : (
          <>
            {campo("base_meses", "Base (meses)")}
            {campo("objetivo_meses", "Objetivo (meses)")}
            {campo("tope_usd", "Tope por OC (USD)")}
          </>
        )}
        <label className="flex items-center gap-2 pb-1.5 text-sm text-slate-700">
          <input type="checkbox" checked={v.recibe_parcial} onChange={(e) => setV({ ...v, recibe_parcial: e.target.checked })} />
          Puede llegar por partes
        </label>
      </div>
      <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">Para la Purchase Order</p>
      <div className="mt-2 grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-xs text-slate-600">
          Razón social del proveedor
          <input className="rounded-md border border-slate-300 px-2 py-1.5 text-sm" value={v.razon_social} onChange={(e) => setV({ ...v, razon_social: e.target.value })} placeholder="Ej. RIZHAO ESHINE TRADING CO.,LTD" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-600">
          AT&apos;N (contacto)
          <input className="rounded-md border border-slate-300 px-2 py-1.5 text-sm" value={v.contacto} onChange={(e) => setV({ ...v, contacto: e.target.value })} placeholder="Ej. Terry" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-600">
          Ship to
          <input className="rounded-md border border-slate-300 px-2 py-1.5 text-sm" value={v.enviar_a} onChange={(e) => setV({ ...v, enviar_a: e.target.value })} placeholder="Ej. Port of Export in China" />
        </label>
      </div>
      <div className="mt-3"><Button type="button" variant="secondary" onClick={guardar} loading={pend}>Guardar ajustes</Button></div>
    </details>
  );
}
