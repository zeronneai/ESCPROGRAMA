"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { completarMapaAction } from "@/actions/mapa";
import { Mapa, type Marca } from "@/components/entregas/mapa";
import { Card } from "@/components/ui";
import { COLORES_VENDEDOR, esChihuahua, zonaDe, type ClienteMapa } from "@/lib/mapa";
import { fmtMonedas } from "@/lib/ventas";

/* eslint-disable @typescript-eslint/no-explicit-any */
type G = any;
declare global {
  interface Window { google?: G; __mapaListo?: () => void; gm_authFailure?: () => void }
}

let cargaGoogle: Promise<G> | null = null;
function cargarGoogle(key: string): Promise<G> {
  if (window.google?.maps?.Map) return Promise.resolve(window.google);
  if (!cargaGoogle) {
    cargaGoogle = new Promise((ok, mal) => {
      window.__mapaListo = () => ok(window.google);
      const s = document.createElement("script");
      s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&language=es&region=MX&loading=async&callback=__mapaListo`;
      s.async = true;
      s.onerror = () => { cargaGoogle = null; mal(new Error("No cargó Google Maps")); };
      document.head.appendChild(s);
    });
  }
  return cargaGoogle;
}

const MEXICO = { s: 14.3, w: -118.6, n: 32.9, e: -86.5 };
const EDO_CHIH = { s: 25.5, w: -109.1, n: 31.85, e: -103.3 };
const fecha = (f: string | null) => (f ? new Date(`${f}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" }) : "-");
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/**
 * Mapa de clientes del Resumen de ventas: un punto por cliente con facturas, del color de su vendedor (el que
 * mas le ha facturado). Vista nacional, estado de Chihuahua y por zona. Debajo, clientes por zona y tipo de
 * empresa por vendedor. Si faltan clientes por ubicar, los completa solo mientras la pagina esta abierta.
 */
export function MapaClientes({ clientes, vendedores, mapsKey, pendientes }: { clientes: ClienteMapa[]; vendedores: { id: string; nombre: string }[]; mapsKey: string | null; pendientes: number }) {
  const router = useRouter();
  const color = useMemo(() => Object.fromEntries(vendedores.map((v, i) => [v.id, COLORES_VENDEDOR[i % COLORES_VENDEDOR.length]])), [vendedores]);
  const nombreV = useMemo(() => Object.fromEntries(vendedores.map((v) => [v.id, v.nombre])), [vendedores]);
  const principal = (c: ClienteMapa) => c.vendedores?.[0]?.id ?? null;

  const [ocultos, setOcultos] = useState<Set<string>>(new Set());
  const [giro, setGiro] = useState<string>("");
  const [vista, setVista] = useState<string>("nacional");
  const [sel, setSel] = useState<string | null>(null);
  const [falla, setFalla] = useState<string | null>(mapsKey ? null : "sin-clave");
  const [faltan, setFaltan] = useState(pendientes);
  const [trabajando, setTrabajando] = useState(false);

  const ubicados = useMemo(() => clientes.filter((c) => c.lat != null && c.lng != null), [clientes]);
  const visibles = useMemo(
    () => ubicados.filter((c) => !ocultos.has(c.vendedores?.[0]?.id ?? "") && (!giro || (c.giro_tipo ?? "Sin investigar") === giro)),
    [ubicados, ocultos, giro],
  );
  const zonas = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of ubicados) if (esChihuahua(c)) m.set(zonaDe(c), (m.get(zonaDe(c)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [ubicados]);
  const giros = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of clientes) m.set(c.giro_tipo ?? "Sin investigar", (m.get(c.giro_tipo ?? "Sin investigar") ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [clientes]);

  // Completa los clientes que falten (ubicacion y giro), unos cuantos por vuelta.
  const corriendo = useRef(false);
  useEffect(() => {
    if (!pendientes || corriendo.current) return;
    corriendo.current = true;
    let vivo = true;
    (async () => {
      setTrabajando(true);
      let antes = Infinity;
      for (let i = 0; i < 60 && vivo; i++) {
        const r = await completarMapaAction();
        if (!r.ok || !r.hechos) break;
        setFaltan(r.quedan);
        router.refresh();
        if (!r.quedan || r.quedan >= antes + 4) break;
        antes = r.quedan;
      }
      setTrabajando(false);
    })();
    return () => { vivo = false; };
  }, [pendientes, router]);

  // ---- Google Maps
  const caja = useRef<HTMLDivElement>(null);
  const mapa = useRef<G>(null);
  const puntos = useRef<G[]>([]);
  const info = useRef<G>(null);
  useEffect(() => {
    if (!mapsKey || !caja.current) return;
    let vivo = true;
    window.gm_authFailure = () => setFalla("clave");
    cargarGoogle(mapsKey)
      .then(async (google) => {
        if (!vivo || !caja.current) return;
        await google.maps.importLibrary?.("maps");
        mapa.current = new google.maps.Map(caja.current, {
          center: { lat: 28.6353, lng: -106.0889 }, zoom: 6, mapTypeControl: true, streetViewControl: false, fullscreenControl: true,
          gestureHandling: "cooperative", clickableIcons: false,
          mapTypeControlOptions: { mapTypeIds: ["roadmap", "hybrid"] },
        });
        info.current = new google.maps.InfoWindow();
        setFalla(null);
        setListo((x) => x + 1);
      })
      .catch(() => setFalla("carga"));
    return () => { vivo = false; };
  }, [mapsKey]);
  const [listo, setListo] = useState(0);

  // Puntos
  useEffect(() => {
    const google = window.google;
    if (!listo || !google || !mapa.current) return;
    for (const p of puntos.current) p.setMap(null);
    puntos.current = visibles.map((c) => {
      const v = principal(c);
      const total = c.monto_mxn + c.monto_usd * 18;
      const m = new google.maps.Marker({
        position: { lat: c.lat, lng: c.lng }, map: mapa.current, title: c.nombre, optimized: true,
        icon: { path: google.maps.SymbolPath.CIRCLE, scale: Math.min(16, 6 + 3 * Math.log10(1 + total / 10000)), fillColor: v ? color[v] : "#64748b", fillOpacity: 0.92, strokeColor: "#ffffff", strokeWeight: 2 },
      });
      m.addListener("click", () => {
        setSel(c.id);
        info.current.setContent(`<div style="font:600 13px system-ui;max-width:220px">${esc(c.nombre)}</div><div style="font:12px system-ui;color:#475569">${esc(c.giro_detalle || c.giro_tipo || "")}</div>`);
        info.current.open({ map: mapa.current, anchor: m });
      });
      return m;
    });
  }, [listo, visibles, color]); // eslint-disable-line react-hooks/exhaustive-deps

  // Encuadre segun la vista
  useEffect(() => {
    const google = window.google;
    if (!listo || !google || !mapa.current) return;
    const b = new google.maps.LatLngBounds();
    if (vista === "nacional") {
      b.extend({ lat: MEXICO.s, lng: MEXICO.w });
      b.extend({ lat: MEXICO.n, lng: MEXICO.e });
      for (const c of visibles) b.extend({ lat: c.lat, lng: c.lng });
    } else if (vista === "chihuahua") {
      b.extend({ lat: EDO_CHIH.s, lng: EDO_CHIH.w });
      b.extend({ lat: EDO_CHIH.n, lng: EDO_CHIH.e });
    } else {
      const en = ubicados.filter((c) => esChihuahua(c) && zonaDe(c) === vista);
      if (!en.length) return;
      for (const c of en) b.extend({ lat: c.lat, lng: c.lng });
    }
    mapa.current.fitBounds(b, 30);
    if (vista !== "nacional" && vista !== "chihuahua") {
      google.maps.event.addListenerOnce(mapa.current, "idle", () => { if (mapa.current.getZoom() > 15) mapa.current.setZoom(15); });
    }
  }, [listo, vista]); // eslint-disable-line react-hooks/exhaustive-deps

  const elegido = clientes.find((c) => c.id === sel) ?? null;
  const toggle = (id: string) => setOcultos((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const porVend = vendedores
    .map((v) => {
      const cs = clientes.filter((c) => principal(c) === v.id);
      const g = new Map<string, number>();
      for (const c of cs) g.set(c.giro_tipo ?? "Sin investigar", (g.get(c.giro_tipo ?? "Sin investigar") ?? 0) + 1);
      return { ...v, n: cs.length, giros: [...g.entries()].sort((a, b) => b[1] - a[1]) };
    })
    .filter((v) => v.n);
  const sinUbicar = clientes.filter((c) => c.lat == null && c.geo_at);

  // Mapa libre de respaldo (si Google no carga).
  const marcasOsm: Marca[] = visibles.map((c) => ({ id: c.id, lat: c.lat!, lng: c.lng!, texto: "", color: color[principal(c) ?? ""] ?? "#64748b", titulo: `${c.nombre}${c.giro_tipo ? ` · ${c.giro_tipo}` : ""}` }));

  return (
    <Card className="space-y-4 p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Mapa de clientes</h2>
          <p className="text-xs text-slate-500">{ubicados.length} clientes con factura en el mapa · cada color es un vendedor (el que más le ha facturado) · el tamaño del punto es lo facturado.</p>
        </div>
        <div className="flex flex-wrap gap-1.5 text-sm">
          {[["nacional", "Nacional"], ["chihuahua", "Estado de Chihuahua"]].map(([k, t]) => (
            <button key={k} type="button" onClick={() => setVista(k)} className={`rounded-full border px-3 py-1 font-semibold ${vista === k ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 text-slate-700 hover:bg-slate-50"}`}>{t}</button>
          ))}
        </div>
      </div>

      {(trabajando || faltan > 0) && (
        <p className="flex items-center gap-2 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">
          {trabajando && <span className="h-3 w-3 animate-spin rounded-full border-2 border-sky-600 border-t-transparent" />}
          {trabajando ? `Ubicando e investigando qué tipo de empresa es cada cliente… faltan ${faltan >= 50 ? "50 o más" : faltan}.` : `Faltan ${faltan} cliente(s) por ubicar; se completan al volver a abrir esta página.`}
        </p>
      )}

      {/* Zonas de Chihuahua */}
      {zonas.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="font-semibold text-slate-500">Zonas de Chihuahua:</span>
          {zonas.map(([z, n]) => (
            <button key={z} type="button" onClick={() => setVista(z)} className={`rounded-full border px-2.5 py-1 font-semibold ${vista === z ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>{z} <span className="opacity-70">{n}</span></button>
          ))}
        </div>
      )}

      <div className="relative">
        {falla ? (
          <div className="space-y-2">
            <Mapa key={vista} centro={vista === "nacional" ? { lat: 24.5, lng: -102 } : { lat: 28.6353, lng: -106.0889 }} marcas={marcasOsm} alto={560} />
            <p className="text-xs text-amber-800">
              {falla === "sin-clave" ? "Mapa básico: falta la clave de Google Maps para el navegador." : "Mapa básico: Google Maps no aceptó la clave. En Google Cloud activa “Maps JavaScript API” para esa clave."}
            </p>
          </div>
        ) : (
          <div ref={caja} className="h-[460px] w-full overflow-hidden rounded-xl border border-slate-300 bg-slate-100 sm:h-[600px]" />
        )}
        {elegido && (
          <div className="absolute bottom-3 left-3 z-10 w-[min(360px,calc(100%-1.5rem))] rounded-xl border border-slate-200 bg-white p-3 text-sm shadow-xl">
            <button type="button" onClick={() => setSel(null)} className="absolute right-2 top-1.5 text-lg text-slate-400" aria-label="Cerrar">×</button>
            <p className="pr-5 font-bold text-slate-900">{elegido.nombre}</p>
            {(elegido.giro_tipo || elegido.giro_detalle) && <p className="mt-0.5 text-slate-700"><b>{elegido.giro_tipo}</b>{elegido.giro_detalle && ` · ${elegido.giro_detalle}`}</p>}
            {elegido.direccion && <p className="mt-1 text-xs text-slate-500">{elegido.direccion}</p>}
            <p className="mt-1 text-xs text-slate-500">Zona: {zonaDe(elegido)}{elegido.exactitud && elegido.exactitud !== "exacta" ? ` · ubicación ${elegido.exactitud}` : ""}</p>
            <div className="mt-2 space-y-0.5">
              {(elegido.vendedores ?? []).map((v) => (
                <p key={v.id} className="flex items-center gap-1.5 text-xs text-slate-700"><span className="h-2.5 w-2.5 rounded-full" style={{ background: color[v.id] ?? "#64748b" }} />{nombreV[v.id] ?? "Vendedor"}: {v.n} factura(s)</p>
              ))}
            </div>
            <p className="mt-2 text-xs text-slate-600">Facturado sin IVA: <b className="text-slate-900">{fmtMonedas({ mxn: elegido.monto_mxn, usd: elegido.monto_usd })}</b> · última {fecha(elegido.ultima)}</p>
          </div>
        )}
      </div>

      {/* Vendedores (colores) y giro */}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {porVend.map((v) => (
          <button key={v.id} type="button" onClick={() => toggle(v.id)} title="Mostrar u ocultar sus clientes" className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 ${ocultos.has(v.id) ? "border-slate-200 text-slate-400 line-through" : "border-slate-300 text-slate-800"}`}>
            <span className="h-3 w-3 rounded-full" style={{ background: ocultos.has(v.id) ? "#cbd5e1" : color[v.id] }} />
            {v.nombre} <span className="text-slate-500">{v.n}</span>
          </button>
        ))}
        <select value={giro} onChange={(e) => setGiro(e.target.value)} className="ml-auto rounded-md border border-slate-300 px-2 py-1.5 text-sm">
          <option value="">Todos los tipos de empresa</option>
          {giros.map(([g, n]) => <option key={g} value={g}>{g} ({n})</option>)}
        </select>
      </div>

      {/* Tipo de empresa por vendedor */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">Tipo de empresa por vendedor</h3>
          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {porVend.map((v) => (
              <div key={v.id} className="px-3 py-2">
                <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-900"><span className="h-3 w-3 rounded-full" style={{ background: color[v.id] }} />{v.nombre} <span className="font-normal text-slate-500">· {v.n} clientes</span></p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {v.giros.map(([g, n]) => (
                    <button key={g} type="button" onClick={() => setGiro(giro === g ? "" : g)} className={`rounded-md px-1.5 py-0.5 text-xs ${giro === g ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}>{g} <b>{n}</b></button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
        <div>
          <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">Clientes por zona</h3>
          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {[...new Set(ubicados.map(zonaDe))]
              .map((z) => ({ z, cs: ubicados.filter((c) => zonaDe(c) === z) }))
              .sort((a, b) => b.cs.length - a.cs.length)
              .map(({ z, cs }) => {
                const pv = new Map<string, number>();
                for (const c of cs) pv.set(principal(c) ?? "", (pv.get(principal(c) ?? "") ?? 0) + 1);
                return (
                  <button key={z} type="button" onClick={() => setVista(esChihuahua(cs[0]) ? z : "nacional")} className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left hover:bg-slate-50">
                    <span className="text-sm font-semibold text-slate-900">{z} <span className="font-normal text-slate-500">{cs.length}</span></span>
                    <span className="flex flex-wrap gap-2">
                      {[...pv.entries()].sort((a, b) => b[1] - a[1]).map(([id, n]) => (
                        <span key={id} className="flex items-center gap-1 text-xs text-slate-700" title={nombreV[id]}><span className="h-2.5 w-2.5 rounded-full" style={{ background: color[id] ?? "#64748b" }} />{n}</span>
                      ))}
                    </span>
                  </button>
                );
              })}
          </div>
          {sinUbicar.length > 0 && (
            <details className="mt-2 text-xs text-slate-600">
              <summary className="cursor-pointer font-semibold">{sinUbicar.length} cliente(s) que no se pudieron ubicar</summary>
              <ul className="mt-1 space-y-0.5">
                {sinUbicar.map((c) => <li key={c.id}>{c.nombre} · <span className="text-slate-400">{c.geo_error ?? "sin dirección"}</span></li>)}
              </ul>
            </details>
          )}
        </div>
      </div>
    </Card>
  );
}
