"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { rutaCalleAction, ubicarDireccionAction, type RutaCalle } from "@/actions/demo-entregas";
import { Mapa, type Marca, type Trazo } from "@/components/entregas/mapa";
import { toast } from "@/components/feedback-global";
import { Button, Card, Input, StatCard } from "@/components/ui";
import type { FacturaLeida } from "@/lib/factura-lector";
import { leerFacturaPdf } from "@/lib/pdf-cliente";
import { aHora, aMin, armarRutas, MIN_DESCARGA, recorrerTramos, type Parada } from "@/lib/rutas";

type Tipo = "pronto" | "despues" | "cliente" | "vendedor" | "paqueteria";
const TIPOS: { id: Tipo; titulo: string; texto: string; icono: string }[] = [
  { id: "pronto", titulo: "Lo más pronto posible", texto: "Sale en la siguiente ruta", icono: "🚚" },
  { id: "despues", titulo: "Después", texto: "Se entrega en la fecha que elijas", icono: "📅" },
  { id: "cliente", titulo: "Viene el cliente por él", texto: "Se entrega en mostrador", icono: "🧍" },
  { id: "vendedor", titulo: "Yo mismo entrego", texto: "El vendedor se lo lleva", icono: "🤝" },
  { id: "paqueteria", titulo: "Paquetería", texto: "Se manda con número de guía", icono: "📦" },
];
const MOTIVOS_NO = ["Cliente cerrado", "No había quien recibiera", "Devolución: rechazó el material", "No alcanzó el tiempo"];
const DIAS = ["D", "L", "M", "X", "J", "V", "S"];
const COLOR = { 1: "#2563eb", 2: "#db2777", espera: "#64748b" } as const;
/** Estados con el mismo color en toda la pantalla: gris pendiente, azul en proceso, verde terminado, rojo problema. */
const PILL = {
  pendiente: "bg-slate-100 text-slate-700 ring-1 ring-slate-200",
  espera: "bg-amber-100 text-amber-800",
  proceso: "bg-sky-100 text-sky-800 ring-1 ring-sky-200",
  hecho: "bg-green-600 text-white",
  problema: "bg-red-100 text-red-800",
} as const;
/** Boton de "marcar como hecho": gris mientras esta pendiente; al picarle queda en verde (y se puede deshacer). */
const BTN_MARCAR = "inline-flex items-center gap-1.5 rounded-lg border-2 border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 shadow-sm hover:border-green-600 hover:bg-green-50 hover:text-green-800";
const BTN_NO = "inline-flex items-center gap-1.5 rounded-lg border-2 border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 shadow-sm hover:border-red-500 hover:bg-red-50 hover:text-red-700";
const MOTIVOS = ["No cabe en el camión", "Falta surtir material", "El cliente no recibe a esta hora", "Queda muy lejos de esta ruta"];
// Av. Heroico Colegio Militar 5901-C (aproximada; se afina sola con el mapa o moviendola a mano).
const BASE0 = { lat: 28.6795, lng: -106.0802 };
const BASE_DIR = "Av. Heroico Colegio Militar 5901-C";

interface Restr { desde: string; hasta: string; dias: number[]; nota: string }
interface Linea { clave: string; descripcion: string; cantidad: number | null; unidad: string }
interface Fac {
  id: string;
  orden: number;
  folio: string;
  cliente: string;
  direccion: string;
  lat: number | null;
  lng: number | null;
  exacta: boolean;
  tipo: Tipo;
  fecha: string;
  restr: Restr | null;
  lineas: Linea[];
  hora: string;
  estado: "espera" | "reparto" | "entregada";
  va: boolean;
  motivo: string;
  noSalio: { ruta: number; motivo: string } | null;
  /** Salio a reparto pero no se pudo entregar (o hubo devolucion): pasa a la siguiente ruta. */
  noEntregada: { ruta: number; motivo: string; por: string; at: string } | null;
  /** Comprobante del repartidor (foto con fecha y hora impresas). */
  foto: string | null;
  entregadaAt: string | null;
  entregadaPor: string | null;
  /** Todo lo que paso con la factura (queda el registro aunque luego se entregue). */
  historial: { at: string; txt: string }[];
  /** Solo paqueteria: sin numero de guia almacen no la ve. */
  paqueteria: string;
  guia: string;
  camion: number | null;
  ruta: number | null;
  eta: string | null;
}

type Nueva = Omit<Fac, "id" | "orden" | "hora" | "estado" | "va" | "motivo" | "noSalio" | "noEntregada" | "camion" | "ruta" | "eta" | "paqueteria" | "guia" | "foto" | "entregadaAt" | "entregadaPor" | "historial"> & { paqueteria?: string; guia?: string };

const REPARTIDORES = ["Juan Pérez", "Luis Gómez", "Ramón Ortiz"];
const MOTIVOS_REP = ["Cliente cerrado", "No había quien recibiera", "Rechazó el material (devolución)", "Dirección incorrecta", "No pagó / pidió otra fecha"];
const fechaHora = () => new Date().toLocaleString("es-MX", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

/** Achica la foto de la camara e imprime abajo la fecha, hora, folio y repartidor. */
async function fotoConSello(file: File, texto: string): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, mal) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = mal;
      i.src = url;
    });
    const k = Math.min(1, 1280 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0, c.width, c.height);
    const t = Math.max(16, Math.round(c.width / 34));
    g.fillStyle = "rgba(0,0,0,0.6)";
    g.fillRect(0, c.height - t * 2.2, c.width, t * 2.2);
    g.fillStyle = "#fff";
    g.font = `bold ${t}px system-ui, sans-serif`;
    g.fillText(texto, t * 0.6, c.height - t * 0.75, c.width - t * 1.2);
    return c.toDataURL("image/jpeg", 0.78);
  } finally {
    URL.revokeObjectURL(url);
  }
}

const hoyISO = () => new Date(Date.now() - 6 * 3600_000).toISOString().slice(0, 10);
const ahora = () => new Date().toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" });
const avisoDe = (r: Restr | null): string | null => {
  if (!r) return null;
  const h = r.desde && r.hasta ? `Recibe ${r.desde} a ${r.hasta}` : r.hasta ? `Recibe hasta ${r.hasta}` : r.desde ? `Recibe desde ${r.desde}` : "";
  const d = r.dias.length && r.dias.length < 7 ? `Solo ${r.dias.slice().sort().map((x) => DIAS[x]).join(" ")}` : "";
  return [h, d, r.nota].filter(Boolean).join(" · ") || null;
};
const hoyNoRecibe = (r: Restr | null) => !!r && r.dias.length > 0 && !r.dias.includes(new Date().getDay());

const EJEMPLOS: Nueva[] = [
  { folio: "ESC-D101", cliente: "FERRETERIA LOS SAUCES", direccion: "AV. TECNOLOGICO 4500, COL. GRANJAS", lat: 28.6672, lng: -106.079, exacta: true, tipo: "pronto", fecha: "", restr: { desde: "", hasta: "13:00", dias: [], nota: "" }, lineas: [{ clave: "ESC-GNA-9", descripcion: "Guante de nitrilo azul T9", cantidad: 40, unidad: "CJ" }, { clave: "ESC-TMA-4040", descripcion: "Microfibra amarilla 40x40", cantidad: 200, unidad: "PZ" }] },
  { folio: "ESC-D102", cliente: "HEGA PINTURAS Y EQUIPOS", direccion: "CALLE ALDAMA 1205, COL. CENTRO", lat: 28.636, lng: -106.076, exacta: true, tipo: "pronto", fecha: "", restr: null, lineas: [{ clave: "ESC-BPMM-90", descripcion: "Bata desechable M", cantidad: 12, unidad: "PQ" }] },
  { folio: "ESC-D103", cliente: "ENSAMBLES DEL NORTE", direccion: "AV. DE LAS INDUSTRIAS 6500, COMPLEJO INDUSTRIAL CHIHUAHUA", lat: 28.712, lng: -106.113, exacta: true, tipo: "pronto", fecha: "", restr: { desde: "08:00", hasta: "15:00", dias: [1, 2, 3, 4, 5], nota: "Entrar por caseta 2" }, lineas: [{ clave: "ESC-MPM-90", descripcion: "Manga de polietileno", cantidad: 60, unidad: "CJ" }, { clave: "ESC-CB-21", descripcion: "Cofia blanca 21\"", cantidad: 30, unidad: "CJ" }, { clave: "ESC-TP-01", descripcion: "Tapete adhesivo", cantidad: 8, unidad: "CJ" }] },
  { folio: "ESC-D104", cliente: "CLIMA PLUS", direccion: "PERIFERICO DE LA JUVENTUD 7500, COL. HACIENDAS", lat: 28.648, lng: -106.133, exacta: true, tipo: "pronto", fecha: "", restr: null, lineas: [{ clave: "ESC-LS-02", descripcion: "Lente de seguridad claro", cantidad: 144, unidad: "PZ" }] },
  { folio: "ESC-D105", cliente: "MATERIALES AGUIRRE", direccion: "AV. NUEVA ESPAÑA 3200, COL. VILLA JUAREZ", lat: 28.605, lng: -106.035, exacta: true, tipo: "pronto", fecha: "", restr: null, lineas: [{ clave: "ESC-GC-10", descripcion: "Guante de carnaza", cantidad: 120, unidad: "PAR" }, { clave: "ESC-CI-01", descripcion: "Cinta de empaque", cantidad: 72, unidad: "PZ" }] },
  { folio: "ESC-D106", cliente: "HOME HAMMER FERRETERIA", direccion: "AV. MIRADOR 4100, COL. MIRADOR", lat: 28.642, lng: -106.105, exacta: true, tipo: "pronto", fecha: "", restr: { desde: "", hasta: "12:00", dias: [], nota: "" }, lineas: [{ clave: "ESC-GNN-8", descripcion: "Guante de nitrilo negro T8", cantidad: 25, unidad: "CJ" }] },
  { folio: "ESC-D107", cliente: "NATURAL Y VIDA SAN FELIPE", direccion: "AV. SAN FELIPE 510, COL. SAN FELIPE", lat: 28.6455, lng: -106.0905, exacta: true, tipo: "cliente", fecha: "", restr: null, lineas: [{ clave: "ESC-CB-21", descripcion: "Cofia blanca 21\"", cantidad: 4, unidad: "CJ" }] },
  { folio: "ESC-D109", cliente: "PINTURAS M & R (CUAUHTEMOC)", direccion: "CALLE ALLENDE 320, CD. CUAUHTEMOC", lat: null, lng: null, exacta: false, tipo: "paqueteria", fecha: "", restr: null, paqueteria: "", guia: "", lineas: [{ clave: "ESC-GNA-9", descripcion: "Guante de nitrilo azul T9", cantidad: 10, unidad: "CJ" }] },
  { folio: "ESC-D108", cliente: "DECK STORE", direccion: "AV. FRANCISCO VILLA 5700, COL. PANAMERICANA", lat: 28.6535, lng: -106.115, exacta: true, tipo: "despues", fecha: "", restr: null, lineas: [{ clave: "ESC-TP-01", descripcion: "Tapete adhesivo", cantidad: 20, unidad: "CJ" }] },
];

/** Demo de Entrega de material: todo vive en esta pantalla, nada se guarda en la base. */
export function EntregasDemo() {
  const [vista, setVista] = useState<"vendedor" | "almacen" | "repartidor">("vendedor");
  // Responsable de cada camion (lo asigna almacen antes de que salga).
  const [responsable, setResponsable] = useState<Record<1 | 2, string>>({ 1: REPARTIDORES[0], 2: REPARTIDORES[1] });
  const [verFoto, setVerFoto] = useState<string | null>(null);
  const [facs, setFacs] = useState<Fac[]>([]);
  const sig = useRef(1);
  const [pestana, setPestana] = useState<Tipo>("pronto");
  const [camiones, setCamiones] = useState<1 | 2>(1);
  const [salida, setSalida] = useState("09:00");
  const [rutaNum, setRutaNum] = useState(1);
  const [salieron, setSalieron] = useState<number[]>([]);
  const [fijo, setFijo] = useState<Record<string, 1 | 2>>({});
  const [base, setBase] = useState(BASE0);
  const [pick, setPick] = useState<{ que: "base" } | { que: "fac"; id: string } | null>(null);
  const [abierta, setAbierta] = useState<string | null>(null);
  const [fallo, setFallo] = useState<{ id: string; motivo: string } | null>(null);
  // Rutas por calle de Google Maps ya consultadas (null = sin clave o fallo: se usan los tiempos estimados).
  const [calle, setCalle] = useState<Record<string, RutaCalle>>({});
  const pedidas = useRef(new Set<string>());

  // El punto de salida se afina con el mapa (si lo encuentra).
  useEffect(() => {
    let vivo = true;
    ubicarDireccionAction(`${BASE_DIR}, Chihuahua`).then((u) => vivo && u?.exacta && setBase({ lat: u.lat, lng: u.lng })).catch(() => undefined);
    return () => { vivo = false; };
  }, []);

  const cambiar = (id: string, c: Partial<Fac>) => setFacs((fs) => fs.map((f) => (f.id === id ? { ...f, ...c } : f)));
  const agregar = (f: Nueva) => {
    const n = sig.current++;
    setFacs((fs) => [...fs, { ...f, id: `f${n}`, orden: n, hora: ahora(), estado: "espera", va: !hoyNoRecibe(f.restr), motivo: hoyNoRecibe(f.restr) ? "El cliente no recibe hoy" : "", noSalio: null, noEntregada: null, paqueteria: f.paqueteria ?? "", guia: f.guia ?? "", foto: null, entregadaAt: null, entregadaPor: null, historial: [{ at: fechaHora(), txt: "Subida por el vendedor" }], camion: null, ruta: null, eta: null }]);
  };
  const ejemplos = () => {
    const ya = new Set(facs.map((f) => f.folio));
    const faltan = EJEMPLOS.filter((e) => !ya.has(e.folio));
    if (!faltan.length) return toast("Ya están cargadas todas las de ejemplo", "info");
    const manana = new Date(Date.now() + 18 * 3600_000).toISOString().slice(0, 10);
    faltan.forEach((e) => agregar({ ...e, fecha: e.tipo === "despues" ? manana : "" }));
    toast(`${faltan.length} facturas de ejemplo subidas. Cambia a “Como almacén”.`, "success");
  };

  // ---- Ruta de "lo mas pronto posible" ----
  const pronto = facs.filter((f) => f.tipo === "pronto").sort((a, b) => a.orden - b.orden);
  const candidatas = pronto.filter((f) => f.estado === "espera");
  const elegidas = candidatas.filter((f) => f.va && f.lat != null && f.lng != null);
  const salidaMin = aMin(salida) ?? 540;
  const rutasEst = useMemo(() => {
    const paradas: Parada[] = elegidas.map((f) => ({ id: f.id, lat: f.lat!, lng: f.lng!, desde: aMin(f.restr?.desde), hasta: aMin(f.restr?.hasta) }));
    // Si ya salio un camion de esta vuelta, lo que queda es del otro.
    const quedan = ([1, 2] as const).filter((k) => k <= camiones && !salieron.includes(k));
    if (!quedan.length) return [];
    const r = armarRutas(base, paradas, quedan.length === 2 ? 2 : 1, salidaMin, quedan.length === 2 ? fijo : {});
    return r.map((x, i) => ({ ...x, camion: quedan[i] }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(elegidas.map((f) => [f.id, f.lat, f.lng, f.restr?.desde, f.restr?.hasta])), camiones, salidaMin, base.lat, base.lng, JSON.stringify(fijo), salieron.join()]);
  // Con Google Maps: tiempos reales por calle (con trafico) y la linea por las calles. Si en ese camion nadie
  // tiene horario, Google elige el orden; si alguien lo tiene, se respeta el orden que cuida los horarios.
  const llave = (r: { orden: Parada[] }) => {
    const libre = r.orden.every((p) => p.desde == null && p.hasta == null);
    const ps = libre ? r.orden.slice().sort((a, b) => a.id.localeCompare(b.id)) : r.orden;
    return { libre, ps, k: `${base.lat.toFixed(5)},${base.lng.toFixed(5)}|${salida}|${libre ? "o" : "f"}|${ps.map((p) => `${p.id}:${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join(";")}` };
  };
  const rutasBase = rutasEst;
  useEffect(() => {
    const t = setTimeout(() => {
      for (const r of rutasBase) {
        if (!r.orden.length) continue;
        const { libre, ps, k } = llave(r);
        if (pedidas.current.has(k)) continue;
        pedidas.current.add(k);
        rutaCalleAction(base, ps.map((p) => ({ lat: p.lat, lng: p.lng })), libre, salida).then((res) => setCalle((c) => ({ ...c, [k]: res }))).catch(() => setCalle((c) => ({ ...c, [k]: null })));
      }
    }, 900);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rutasBase]);
  const rutas = rutasBase.map((r) => {
    if (!r.orden.length) return { ...r, linea: null as { lat: number; lng: number }[] | null, google: false };
    const { ps, k } = llave(r);
    const g = calle[k];
    if (!g) return { ...r, linea: null, google: false };
    const orden = g.orden.map((i) => ps[i]);
    return { camion: r.camion, orden, ruta: recorrerTramos(orden, g.tramos, salidaMin), linea: g.linea.length > 1 ? g.linea : null, google: true };
  });
  const conGoogle = rutas.some((r) => r.google);
  const porId = new Map(facs.map((f) => [f.id, f]));
  const paradaDe = new Map<string, { camion: number; n: number; llega: number; tarde: boolean; espera: number }>();
  rutas.forEach((r) => r.ruta.paradas.forEach((p, i) => paradaDe.set(p.id, { camion: r.camion, n: i + 1, llega: p.llega, tarde: p.tarde, espera: p.espera })));
  const sinMotivo = candidatas.filter((f) => !f.va && !f.motivo.trim());

  const salio = (camion: number) => {
    const r = rutas.find((x) => x.camion === camion);
    if (!r || !r.orden.length) return;
    if (sinMotivo.length) return toast(`Pon por qué no sale: ${sinMotivo.map((f) => f.folio).join(", ")}`, "error");
    const eta = new Map(r.ruta.paradas.map((p) => [p.id, aHora(p.llega)]));
    setFacs((fs) => fs.map((f) => (eta.has(f.id) ? { ...f, estado: "reparto", camion, ruta: rutaNum, eta: eta.get(f.id)!, noSalio: null, noEntregada: null, historial: [...f.historial, { at: fechaHora(), txt: `Salió a reparto · ruta ${rutaNum} · camión ${camion} (${responsable[camion as 1 | 2]})` }] } : f.tipo === "pronto" && f.estado === "espera" && !f.va ? { ...f, noSalio: { ruta: rutaNum, motivo: f.motivo }, historial: [...f.historial, { at: fechaHora(), txt: `No salió en la ruta ${rutaNum}: ${f.motivo}` }] } : f)));
    setSalieron((s) => [...s, camion]);
    toast(`Camión ${camion} en reparto: a los vendedores ya les sale “En reparto” en ${r.orden.length} factura(s).`, "success");
  };
  const siguienteRuta = () => {
    setRutaNum((n) => n + 1);
    setSalieron([]);
    setFijo({});
    setFacs((fs) => fs.map((f) => (f.tipo === "pronto" && f.estado === "espera" ? { ...f, va: !hoyNoRecibe(f.restr), motivo: hoyNoRecibe(f.restr) ? "El cliente no recibe hoy" : "" } : f)));
  };
  const vueltaTerminada = salieron.length > 0 && rutas.every((r) => r.orden.length === 0);

  const marcas: Marca[] = [
    ...pronto.filter((f) => f.lat != null && f.estado !== "entregada").map((f): Marca => {
      const p = paradaDe.get(f.id);
      const aviso = avisoDe(f.restr);
      return {
        id: f.id, lat: f.lat!, lng: f.lng!,
        texto: f.estado === "reparto" ? "🚚" : p ? String(p.n) : "…",
        color: f.estado === "reparto" ? COLOR[(f.camion ?? 1) as 1 | 2] : p ? COLOR[p.camion as 1 | 2] : COLOR.espera,
        titulo: `${f.folio} · ${f.cliente}${p ? ` · llega ${aHora(p.llega)}` : f.estado === "reparto" ? " · en reparto" : " · en espera"}`,
        aviso: aviso ? `${aviso}${p?.tarde ? " · LLEGA TARDE" : ""}` : null,
        apagado: !p && f.estado !== "reparto",
      };
    }),
  ];
  const trazos: Trazo[] = rutas.filter((r) => r.orden.length).map((r) => ({ color: COLOR[r.camion as 1 | 2], puntos: r.linea ?? [base, ...r.orden.map((p) => ({ lat: p.lat, lng: p.lng })), base] }));

  // Paqueteria: almacen solo ve las que ya tienen numero de guia.
  const visible = (f: Fac) => f.tipo !== "paqueteria" || f.guia.trim().length > 0;
  const cuenta = (t: Tipo) => facs.filter((f) => f.tipo === t && f.estado !== "entregada" && visible(f)).length;
  /** No se entrego (lo marca el repartidor en el lugar o almacen si al repartidor se le paso): queda el registro y pasa a la siguiente ruta. */
  const noSePudo = (f: Fac, motivo: string, por: string) => {
    const at = fechaHora();
    cambiar(f.id, { estado: "espera", va: true, motivo: "", noEntregada: { ruta: f.ruta ?? rutaNum, motivo, por, at }, camion: null, eta: null, historial: [...f.historial, { at, txt: `No entregada (marcó ${por}): ${motivo}` }] });
    setFallo(null);
    toast(`${f.folio}: no entregada. Regresa a la lista de almacén para la siguiente ruta y el vendedor ya ve el motivo.`, "info");
  };
  const deshacer = (f: Fac) => {
    cambiar(f.id, { estado: f.tipo === "pronto" && f.camion ? "reparto" : "espera", foto: null, entregadaAt: null, entregadaPor: null, historial: [...f.historial, { at: fechaHora(), txt: "Se deshizo la entrega (almacén)" }] });
    toast(`${f.folio} regresó a pendiente.`, "info");
  };
  const entregar = (f: Fac, por: string, foto: string | null) => {
    const at = fechaHora();
    cambiar(f.id, { estado: "entregada", foto, entregadaAt: at, entregadaPor: por, noEntregada: null, historial: [...f.historial, { at, txt: `Entregada (${por})${foto ? " con foto" : ""}` }] });
    setFallo(null);
  };

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center justify-between gap-3 border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        <span><b>Demostración.</b> Nada se guarda en la base ni lo ve nadie más. Sube facturas como vendedor (PDF de cualquier folio) y arma la ruta como almacén.</span>
        <span className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" className="text-xs" onClick={ejemplos}>Cargar facturas de ejemplo</Button>
          {facs.length > 0 && <Button type="button" variant="secondary" className="text-xs" onClick={() => { setFacs([]); setRutaNum(1); setSalieron([]); setFijo({}); }}>Reiniciar</Button>}
        </span>
      </Card>
      <div className="grid gap-2 md:grid-cols-3">
        {([["vendedor", "Vendedor", "Sube facturas y ve su estatus"], ["almacen", `Almacén (Víctor)${candidatas.length ? ` · ${candidatas.length}` : ""}`, "Arma rutas y asigna camión"], ["repartidor", "Repartidor", "Su lista, fotos y no entregadas"]] as const).map(([v, t, d]) => (
          <div key={v} className={`flex items-center rounded-xl border-2 bg-white p-1 ${vista === v ? "border-brand-600" : "border-slate-200"}`}>
            <button type="button" onClick={() => setVista(v)} className={`min-w-0 flex-1 rounded-lg px-3 py-2 text-left ${vista === v ? "bg-brand-600 text-white" : "text-slate-700 hover:bg-slate-50"}`}>
              <span className="block text-sm font-bold">{t}</span>
              <span className={`block truncate text-[11px] ${vista === v ? "text-white/80" : "text-slate-500"}`}>{d}</span>
            </button>
          </div>
        ))}
      </div>
      {verFoto && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/80 p-4" onClick={() => setVerFoto(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={verFoto} alt="Foto de la entrega" className="max-h-full max-w-full rounded-xl shadow-2xl" />
        </div>
      )}

      {vista === "repartidor" && (
        <Repartidor facs={facs} responsable={responsable} paradaDe={paradaDe} entregar={entregar} noSePudo={noSePudo} verFoto={setVerFoto} />
      )}

      {vista === "vendedor" && (
        <div className="grid gap-4 xl:grid-cols-2">
          <Subir onSubir={agregar} folios={facs.map((f) => f.folio)} />
          <MisFacturas facs={facs} cambiar={cambiar} verFoto={setVerFoto} />
        </div>
      )}

      {vista === "almacen" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-slate-900">Entrega de material</h2>
            <span className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
              <span className={`rounded-full px-2 py-0.5 ${PILL.pendiente}`}>Pendiente</span>
              <span className={`rounded-full px-2 py-0.5 ${PILL.proceso}`}>En reparto</span>
              <span className={`rounded-full px-2 py-0.5 ${PILL.hecho}`}>Entregada</span>
              <span className={`rounded-full px-2 py-0.5 ${PILL.problema}`}>No entregada</span>
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
            {TIPOS.map((t) => (
              <button key={t.id} type="button" onClick={() => setPestana(t.id)} className={`rounded-xl border-2 p-3 text-left ${pestana === t.id ? "border-brand-600 bg-brand-50" : "border-slate-200 bg-white hover:border-slate-300"}`}>
                <span className="flex items-center justify-between text-sm font-bold text-slate-900"><span>{t.icono} {t.titulo}</span><span className={`rounded-full px-2 py-0.5 text-xs ${cuenta(t.id) ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-500"}`}>{cuenta(t.id)}</span></span>
              </button>
            ))}
          </div>

          {pestana !== "pronto" && <ListaSimple tipo={pestana} facs={facs.filter((f) => f.tipo === pestana && visible(f))} cambiar={cambiar} entregar={(f) => entregar(f, "almacén", null)} deshacer={deshacer} />}

          {pestana === "pronto" && (
            <>
              <Card className="flex flex-wrap items-center gap-x-5 gap-y-2 p-3 text-sm">
                <span className="font-bold text-slate-900">Ruta {rutaNum} de hoy</span>
                <label className="flex items-center gap-2">Camiones
                  <span className="flex rounded-lg border border-slate-300 p-0.5">
                    {([1, 2] as const).map((n) => <button key={n} type="button" disabled={salieron.length > 0} onClick={() => setCamiones(n)} className={`rounded-md px-3 py-1 text-xs font-bold disabled:opacity-60 ${camiones === n ? "bg-slate-800 text-white" : "text-slate-600"}`}>{n === 1 ? "1 camión" : "2 camiones"}</button>)}
                  </span>
                </label>
                {([1, 2] as const).filter((k) => k <= camiones).map((k) => (
                  <label key={k} className="flex items-center gap-1.5 text-xs">
                    <span className="h-3 w-3 rounded-full" style={{ background: COLOR[k] }} />Responsable camión {k}
                    <select value={responsable[k]} disabled={salieron.includes(k)} onChange={(e) => setResponsable({ ...responsable, [k]: e.target.value })} className="rounded-md border border-slate-300 px-1.5 py-1 text-xs">
                      {REPARTIDORES.map((r) => <option key={r}>{r}</option>)}
                    </select>
                  </label>
                ))}
                <label className="flex items-center gap-2">Sale a las <input type="time" value={salida} onChange={(e) => setSalida(e.target.value)} className="rounded-md border border-slate-300 px-2 py-1" /></label>
                <span className="text-xs text-slate-500">Sale de {BASE_DIR}. <button type="button" className="underline" onClick={() => setPick({ que: "base" })}>Mover punto de salida</button></span>
                {vueltaTerminada && <Button type="button" className="ml-auto text-xs" onClick={siguienteRuta}>Armar la ruta {rutaNum + 1}{candidatas.length ? ` (${candidatas.length} en espera)` : ""}</Button>}
              </Card>

              <div className="grid gap-4 xl:grid-cols-[minmax(360px,440px)_1fr]">
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Facturas en el orden en que se subieron</p>
                  {pronto.length === 0 && <Card className="p-4 text-sm text-slate-500">Todavía no suben facturas para entregar lo más pronto posible.</Card>}
                  {pronto.map((f) => {
                    const p = paradaDe.get(f.id);
                    const aviso = avisoDe(f.restr);
                    const listo = f.estado !== "espera";
                    return (
                      <Card key={f.id} className={`space-y-2 p-3 ${f.estado === "entregada" ? "border-green-200 bg-green-50/50" : f.estado === "reparto" ? "border-sky-200 bg-sky-50/40" : f.va ? "" : "border-slate-300 bg-slate-50"}`}>
                        <div className="flex items-start gap-3">
                          {!listo && <input type="checkbox" checked={f.va} onChange={(e) => cambiar(f.id, { va: e.target.checked, motivo: e.target.checked ? "" : f.motivo })} className="mt-1 h-5 w-5 accent-green-600" aria-label={`${f.folio} va en esta ruta`} />}
                          <div className="min-w-0 flex-1">
                            <p className="flex flex-wrap items-center gap-1.5 text-sm font-bold text-slate-900">
                              <span className="text-xs font-semibold text-slate-400">#{f.orden}</span> {f.folio}
                              {p && <span className="rounded-full px-2 py-0.5 text-[11px] font-bold text-white" style={{ background: COLOR[p.camion as 1 | 2] }}>Camión {p.camion} · parada {p.n} · {aHora(p.llega)}</span>}
                              {f.estado === "reparto" && <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${PILL.proceso}`}>🚚 En reparto · camión {f.camion} · {f.eta}</span>}
                              {f.estado === "entregada" && <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${PILL.hecho}`}>✓ Entregada</span>}
                              {p?.tarde && <span className="rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white">Llega tarde</span>}
                            </p>
                            <p className="truncate text-xs text-slate-600">{f.cliente}</p>
                            <p className="text-xs text-slate-500">{f.direccion} · subida {f.hora}</p>
                            {aviso && <p className="mt-1 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900">⏰ {aviso}{hoyNoRecibe(f.restr) ? " · HOY NO RECIBE" : ""}</p>}
                            {f.estado === "espera" && f.noEntregada && <p className="mt-1 rounded bg-red-50 px-1.5 py-1 text-[11px] font-semibold text-red-800">No entregada en la ruta {f.noEntregada.ruta} ({f.noEntregada.por}, {f.noEntregada.at}): {f.noEntregada.motivo}</p>}
                            {f.estado === "entregada" && <p className="mt-1 flex flex-wrap items-center gap-2 text-[11px] font-semibold text-green-800">✓ Entregada {f.entregadaAt} por {f.entregadaPor}{f.foto && <button type="button" onClick={() => setVerFoto(f.foto)} className="overflow-hidden rounded border border-green-300"><img src={f.foto} alt="Foto de la entrega" className="h-10 w-14 object-cover" /></button>}<button type="button" onClick={() => deshacer(f)} className="font-normal text-slate-500 underline">Deshacer</button></p>}
                            {f.lat == null && <p className="mt-1 text-xs font-semibold text-red-700">No encontré la dirección en el mapa. <button type="button" className="underline" onClick={() => setPick({ que: "fac", id: f.id })}>Ubicarla a mano</button></p>}
                            {f.lat != null && !f.exacta && !listo && <p className="mt-1 text-[11px] text-amber-700">Ubicación aproximada (por colonia). <button type="button" className="underline" onClick={() => setPick({ que: "fac", id: f.id })}>Corregir en el mapa</button></p>}
                          </div>
                          <button type="button" onClick={() => setAbierta(abierta === f.id ? null : f.id)} className="shrink-0 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700">{abierta === f.id ? "Cerrar" : `${f.lineas.length} art.`}</button>
                        </div>
                        {abierta === f.id && (
                          <table className="w-full text-xs">
                            <tbody>
                              {f.lineas.map((l, i) => <tr key={i} className="border-t border-slate-100"><td className="py-1 pr-2 font-mono text-slate-500">{l.clave}</td><td className="py-1 pr-2">{l.descripcion}</td><td className="py-1 text-right font-semibold tabular-nums">{l.cantidad ?? ""} {l.unidad}</td></tr>)}
                              {f.lineas.length === 0 && <tr><td className="py-1 text-slate-500">No se leyeron artículos del PDF.</td></tr>}
                            </tbody>
                          </table>
                        )}
                        {!listo && !f.va && (
                          <div className="space-y-1.5 rounded-md border border-slate-200 bg-white p-2">
                            <p className="text-xs font-semibold text-slate-700">Se queda en espera. ¿Por qué no sale en esta ruta? <span className="font-normal text-slate-500">(se lo decimos al vendedor)</span></p>
                            <div className="flex flex-wrap gap-1.5">
                              {MOTIVOS.map((m) => <button key={m} type="button" onClick={() => cambiar(f.id, { motivo: m })} className={`rounded-full border px-2.5 py-1 text-xs ${f.motivo === m ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 text-slate-700"}`}>{m}</button>)}
                            </div>
                            <Input value={f.motivo} maxLength={200} onChange={(e) => cambiar(f.id, { motivo: e.target.value })} placeholder="Otro motivo" className={f.motivo.trim() ? "" : "border-red-300"} />
                          </div>
                        )}
                        {!listo && p && camiones === 2 && salieron.length === 0 && (
                          <button type="button" className="text-xs text-slate-500 underline" onClick={() => setFijo((x) => ({ ...x, [f.id]: p.camion === 1 ? 2 : 1 }))}>Pasar al camión {p.camion === 1 ? 2 : 1}</button>
                        )}
                        {f.estado === "reparto" && (
                          <div className="space-y-2">
                            <div className="flex gap-2">
                              <button type="button" onClick={() => entregar(f, "almacén", null)} className={`flex-1 justify-center ${BTN_MARCAR}`}><span className="h-3.5 w-3.5 rounded-full border-2 border-current" aria-hidden />Marcar entregada</button>
                              <button type="button" onClick={() => setFallo(fallo?.id === f.id ? null : { id: f.id, motivo: "" })} className={`flex-1 justify-center ${fallo?.id === f.id ? "inline-flex items-center gap-1.5 rounded-lg border-2 border-red-500 bg-red-50 px-3 py-2 text-xs font-bold text-red-700" : BTN_NO}`}>✗ No se pudo entregar</button>
                            </div>
                            {fallo?.id === f.id && (
                              <div className="space-y-1.5 rounded-md border border-red-200 bg-white p-2">
                                <p className="text-[11px] text-slate-500">Lo normal es que lo marque el repartidor desde su celular; esto es por si se le pasó.</p>
                                <p className="text-xs font-semibold text-slate-700">¿Por qué no se entregó? <span className="font-normal text-slate-500">(; se le avisa al vendedor y pasa a la siguiente ruta)</span></p>
                                <div className="flex flex-wrap gap-1.5">
                                  {MOTIVOS_NO.map((m) => <button key={m} type="button" onClick={() => setFallo({ id: f.id, motivo: m })} className={`rounded-full border px-2.5 py-1 text-xs ${fallo.motivo === m ? "border-red-600 bg-red-600 text-white" : "border-slate-300 text-slate-700"}`}>{m}</button>)}
                                </div>
                                <Input value={fallo.motivo} maxLength={200} onChange={(e) => setFallo({ id: f.id, motivo: e.target.value })} placeholder="Otro motivo" />
                                <div className="flex gap-2">
                                  <Button type="button" variant="danger" className="text-xs" disabled={!fallo.motivo.trim()} onClick={() => noSePudo(f, fallo.motivo.trim(), "almacén")}>Pasar a la siguiente ruta</Button>
                                  <Button type="button" variant="secondary" className="text-xs" onClick={() => setFallo(null)}>Cancelar</Button>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </Card>
                    );
                  })}
                </div>

                <div className="space-y-3">
                  <Mapa centro={base} marcas={marcas} trazos={trazos} base={{ ...base, titulo: "Salida" }} onPick={pick ? (pt) => {
                    if (pick.que === "base") setBase(pt);
                    else cambiar(pick.id, { lat: pt.lat, lng: pt.lng, exacta: true });
                    setPick(null);
                  } : null}>
                    {pick && <div className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white shadow-lg">Pica en el mapa dónde {pick.que === "base" ? "está el punto de salida" : `se entrega ${porId.get(pick.id)?.folio}`}. <button type="button" className="underline" onClick={() => setPick(null)}>Cancelar</button></div>}
                  </Mapa>
                  <div className={`grid gap-3 ${rutas.length === 2 ? "lg:grid-cols-2" : ""}`}>
                    {rutas.map((r) => (
                      <Card key={r.camion} className="space-y-2 p-3" style={{ borderColor: COLOR[r.camion as 1 | 2] }}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-bold" style={{ color: COLOR[r.camion as 1 | 2] }}>Camión {r.camion} ({responsable[r.camion as 1 | 2]}) · ruta sugerida {r.orden.length > 0 && <span className={`ml-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${r.google ? "bg-green-100 text-green-800" : "bg-slate-100 text-slate-600"}`}>{r.google ? "Google Maps · con tráfico" : "tiempos estimados"}</span>}</p>
                          {r.orden.length > 0 && <span className="text-xs text-slate-500">{r.orden.length} parada(s) · {r.ruta.km.toFixed(1)} km · regresa {aHora(r.ruta.regreso)}</span>}
                        </div>
                        {r.orden.length === 0 ? <p className="text-xs text-slate-500">Sin paradas.</p> : (
                          <ol className="space-y-1 text-xs">
                            <li className="text-slate-500">{salida} · Sale de {BASE_DIR}</li>
                            {r.ruta.paradas.map((p, i) => {
                              const f = porId.get(p.id)!;
                              return (
                                <li key={p.id} className="flex items-start gap-2">
                                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-black text-white" style={{ background: COLOR[r.camion as 1 | 2] }}>{i + 1}</span>
                                  <span className="min-w-0 flex-1"><b>{aHora(p.llega)}</b> · {f.folio} · {f.cliente}
                                    {p.espera > 1 && <span className="text-amber-700"> · espera {Math.round(p.espera)} min a que abran</span>}
                                    {p.tarde && <b className="text-red-700"> · llega después de las {f.restr?.hasta}</b>}
                                    {avisoDe(f.restr) && !p.tarde && <span className="text-amber-700"> · {avisoDe(f.restr)}</span>}
                                  </span>
                                </li>
                              );
                            })}
                            <li className="text-slate-500">{aHora(r.ruta.regreso)} · De regreso en almacén</li>
                          </ol>
                        )}
                        {r.orden.length > 0 && <button type="button" onClick={() => salio(r.camion)} className="w-full rounded-lg px-3 py-2.5 text-sm font-bold text-white shadow hover:brightness-110" style={{ background: COLOR[r.camion as 1 | 2] }}>🚚 Marcar que ya salió el camión {r.camion}</button>}
                        {r.orden.length > 0 && <p className="text-center text-[11px] text-slate-500">Al marcarlo, a los vendedores les cambia a “En reparto” y al repartidor le aparece su lista.</p>}
                      </Card>
                    ))}
                  </div>
                  {salieron.length > 0 && <p className={`inline-block rounded-full px-3 py-1 text-xs font-bold ${PILL.proceso}`}>🚚 En reparto: camión {salieron.join(" y ")} de la ruta {rutaNum}</p>}
                  <p className="text-[11px] text-slate-500">La ruta se calcula sola: sale de almacén, pasa primero por quien cierra más temprano y cuenta {MIN_DESCARGA} min de descarga por cliente. {conGoogle ? "Los tiempos y la línea son de Google Maps, por calle y con tráfico." : "Sin Google Maps los tiempos son estimados (línea recta y velocidad de ciudad)."}</p>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function ListaSimple({ tipo, facs, cambiar, entregar, deshacer }: { tipo: Tipo; facs: Fac[]; cambiar: (id: string, c: Partial<Fac>) => void; entregar: (f: Fac) => void; deshacer: (f: Fac) => void }) {
  const orden = (a: Fac, b: Fac) => (tipo === "despues" ? a.fecha.localeCompare(b.fecha) : 0) || a.orden - b.orden;
  const pend = facs.filter((f) => f.estado !== "entregada").sort(orden);
  const hechas = facs.filter((f) => f.estado === "entregada").sort(orden);
  const accion = tipo === "cliente" ? "Marcar entregada al cliente" : tipo === "vendedor" ? "Marcar que se la llevó" : tipo === "paqueteria" ? "Marcar entregada a la paquetería" : "Marcar entregada";
  const hecho = tipo === "cliente" ? "Entregada al cliente" : tipo === "vendedor" ? "Se la llevó el vendedor" : tipo === "paqueteria" ? "Entregada a la paquetería" : "Entregada";
  const espera = tipo === "cliente" ? "Esperando al cliente" : tipo === "vendedor" ? "Esperando al vendedor" : tipo === "paqueteria" ? "Por entregar a la paquetería" : "Programada";
  if (!facs.length) return <Card className="p-4 text-sm text-slate-500">No hay facturas en este apartado.{tipo === "paqueteria" ? " Las de paquetería aparecen aquí hasta que el vendedor sube el número de guía." : ""}</Card>;
  const fila = (f: Fac) => (
    <Card key={f.id} className={`flex flex-wrap items-center gap-3 p-3 ${f.estado === "entregada" ? "border-green-200 bg-green-50/50" : ""}`}>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-1.5 text-sm font-bold text-slate-900">
          {f.folio}
          {f.estado === "entregada"
            ? <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${PILL.hecho}`}>✓ {hecho}{f.entregadaAt ? ` · ${f.entregadaAt}` : ""}</span>
            : <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${PILL.pendiente}`}>{espera}</span>}
          {tipo === "despues" && f.fecha && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-bold text-sky-800">Entregar el {new Date(`${f.fecha}T12:00:00`).toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short" })}</span>}
        </p>
        <p className="text-xs text-slate-600">{f.cliente}</p>
        <p className="text-xs text-slate-500">{f.direccion} · subida {f.hora} · {f.lineas.length} artículo(s)</p>
        {tipo === "paqueteria" && <p className="mt-1 inline-block rounded bg-violet-100 px-1.5 py-0.5 text-[11px] font-semibold text-violet-900">📦 {f.paqueteria || "Paquetería"} · guía {f.guia}</p>}
        {avisoDe(f.restr) && <p className="mt-1 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900">⏰ {avisoDe(f.restr)}</p>}
      </div>
      {f.estado === "entregada" ? (
        <span className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-lg border-2 border-green-600 bg-green-600 px-3 py-2 text-xs font-bold text-white">✓ {hecho}</span>
          <button type="button" onClick={() => deshacer(f)} className="text-xs text-slate-500 underline">Deshacer</button>
        </span>
      ) : (
        <span className="flex flex-wrap gap-2">
          {tipo === "despues" && <Button type="button" variant="secondary" className="text-xs" onClick={() => cambiar(f.id, { tipo: "pronto", va: true })}>Pasar a la ruta de hoy</Button>}
          <button type="button" onClick={() => entregar(f)} className={BTN_MARCAR}><span className="h-3.5 w-3.5 rounded-full border-2 border-current" aria-hidden />{accion}</button>
        </span>
      )}
    </Card>
  );
  return (
    <div className="space-y-2">
      {pend.length === 0 && <Card className="p-3 text-sm text-slate-500">Nada pendiente aquí.</Card>}
      {pend.map(fila)}
      {hechas.length > 0 && <p className="pt-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Ya entregadas ({hechas.length})</p>}
      {hechas.map(fila)}
    </div>
  );
}

function MisFacturas({ facs, cambiar, verFoto }: { facs: Fac[]; cambiar: (id: string, c: Partial<Fac>) => void; verFoto: (u: string) => void }) {
  const [guias, setGuias] = useState<Record<string, { paq: string; guia: string }>>({});
  const faltanGuia = facs.filter((f) => f.tipo === "paqueteria" && !f.guia.trim() && f.estado !== "entregada").length;
  const estatus = (f: Fac): { txt: string; cls: string } => {
    if (f.estado === "entregada") return { txt: f.tipo === "paqueteria" ? "✓ Entregada a la paquetería" : `✓ Entregada${f.entregadaAt ? ` · ${f.entregadaAt}` : ""}`, cls: PILL.hecho };
    if (f.estado === "reparto") return { txt: `🚚 En reparto · camión ${f.camion} · llega aprox. ${f.eta}`, cls: PILL.proceso };
    if (f.tipo === "paqueteria") return f.guia.trim() ? { txt: "En almacén, por entregar a la paquetería", cls: PILL.pendiente } : { txt: "⚠ Falta subir la guía", cls: "bg-red-600 text-white" };
    if (f.tipo === "despues") return { txt: `Programada para el ${f.fecha}`, cls: PILL.pendiente };
    if (f.tipo === "cliente") return { txt: "Esperando a que venga el cliente", cls: PILL.pendiente };
    if (f.tipo === "vendedor") return { txt: "Lista para que te la lleves", cls: PILL.pendiente };
    if (f.noEntregada) return { txt: "No se entregó · sale en la siguiente ruta", cls: PILL.problema };
    if (f.noSalio) return { txt: "Sale en la siguiente ruta", cls: PILL.espera };
    return { txt: "En almacén, armando ruta", cls: PILL.pendiente };
  };
  return (
    <Card className="space-y-3 p-4">
      <div>
        <h2 className="text-base font-semibold text-slate-900">Estatus de entrega de mis facturas</h2>
        <p className="text-xs text-slate-500">Como en la bitácora: cada factura que subes y en qué va.</p>
      </div>
      {faltanGuia > 0 && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">Tienes {faltanGuia} factura(s) de paquetería sin número de guía. Almacén no las ve hasta que la subas.</p>}
      {facs.length === 0 && <p className="text-sm text-slate-500">Aquí verás cada factura que subas y en qué va.</p>}
      <div className="divide-y divide-slate-100">
        {facs.slice().reverse().map((f) => {
          const t = TIPOS.find((x) => x.id === f.tipo)!;
          const e = estatus(f);
          const g = guias[f.id] ?? { paq: f.paqueteria, guia: "" };
          return (
            <div key={f.id} className="space-y-1.5 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm"><b>{f.folio}</b> <span className="text-slate-500">· {f.cliente}</span></span>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${e.cls}`}>{e.txt}</span>
              </div>
              <p className="text-xs text-slate-500">{t.icono} {t.titulo} · subida {f.hora}{f.tipo === "paqueteria" && f.guia.trim() ? ` · ${f.paqueteria || "Paquetería"} · guía ${f.guia}` : ""}</p>
              {f.tipo === "paqueteria" && !f.guia.trim() && f.estado !== "entregada" && (
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-red-200 bg-red-50 p-2">
                  <Input value={g.paq} maxLength={40} onChange={(ev) => setGuias({ ...guias, [f.id]: { ...g, paq: ev.target.value } })} placeholder="Paquetería (ej. Estafeta)" className="w-44" />
                  <Input value={g.guia} maxLength={40} onChange={(ev) => setGuias({ ...guias, [f.id]: { ...g, guia: ev.target.value } })} placeholder="Número de guía" className="w-48" />
                  <Button type="button" className="text-xs" disabled={g.guia.trim().length < 4} onClick={() => { cambiar(f.id, { guia: g.guia.trim(), paqueteria: g.paq.trim() }); toast(`Guía de ${f.folio} guardada: a almacén ya le aparece.`, "success"); }}>Subir guía</Button>
                </div>
              )}
              {f.estado === "espera" && f.noEntregada && <p className="rounded-md bg-red-50 px-2 py-1.5 text-xs text-red-900"><b>No se pudo entregar en la ruta {f.noEntregada.ruta}</b> ({f.noEntregada.at}, marcó {f.noEntregada.por}): {f.noEntregada.motivo}. Pasa a la siguiente ruta.</p>}
              {f.estado === "entregada" && f.foto && (
                <button type="button" onClick={() => verFoto(f.foto!)} className="flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 p-1 pr-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={f.foto} alt="" className="h-10 w-14 rounded object-cover" />
                  Ver foto de la entrega ({f.entregadaPor})
                </button>
              )}
              {f.historial.length > 1 && (
                <details className="text-[11px] text-slate-500">
                  <summary className="cursor-pointer">Registro ({f.historial.length})</summary>
                  <ul className="mt-1 space-y-0.5 border-l-2 border-slate-200 pl-2">{f.historial.map((h, i) => <li key={i}><b>{h.at}</b> · {h.txt}</li>)}</ul>
                </details>
              )}
              {f.estado === "espera" && f.noSalio && <p className="rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-900"><b>No salió en la ruta {f.noSalio.ruta}:</b> {f.noSalio.motivo}. Saldrá en la siguiente ruta.</p>}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

type Pd = Map<string, { camion: number; n: number; llega: number; tarde: boolean; espera: number }>;

/** Vista del repartidor (pensada para el celular): solo las facturas de su camion, en orden de ruta. */
function Repartidor({ facs, responsable, paradaDe, entregar, noSePudo, verFoto }: {
  facs: Fac[];
  responsable: Record<1 | 2, string>;
  paradaDe: Pd;
  entregar: (f: Fac, por: string, foto: string | null) => void;
  noSePudo: (f: Fac, motivo: string, por: string) => void;
  verFoto: (u: string) => void;
}) {
  const [yo, setYo] = useState(REPARTIDORES[0]);
  const [no, setNo] = useState<{ id: string; motivo: string } | null>(null);
  const [subiendo, setSubiendo] = useState<string | null>(null);
  const camara = useRef<HTMLInputElement>(null);
  const paraFoto = useRef<Fac | null>(null);
  const misCam = ([1, 2] as const).filter((k) => responsable[k] === yo);
  const enRuta = facs.filter((f) => f.estado === "reparto" && misCam.includes(f.camion as 1 | 2)).sort((a, b) => (a.eta ?? "").localeCompare(b.eta ?? ""));
  const porSalir = facs.filter((f) => f.estado === "espera" && f.va && misCam.includes((paradaDe.get(f.id)?.camion ?? 0) as 1 | 2)).sort((a, b) => (paradaDe.get(a.id)?.n ?? 0) - (paradaDe.get(b.id)?.n ?? 0));
  const hechas = facs.filter((f) => (f.entregadaPor === yo) || (f.noEntregada?.por === yo));

  const tomarFoto = (f: Fac) => {
    paraFoto.current = f;
    if (camara.current) {
      camara.current.value = "";
      camara.current.click();
    }
  };
  const conFoto = async (file: File | undefined) => {
    const f = paraFoto.current;
    if (!file || !f) return;
    setSubiendo(f.id);
    try {
      const foto = await fotoConSello(file, `${fechaHora()} · ${f.folio} · ${yo}`);
      entregar(f, yo, foto);
      toast(`${f.folio} entregada con foto. Ya lo ven almacén y el vendedor.`, "success");
    } catch {
      toast("No se pudo leer la foto. Intenta otra vez.", "error");
    }
    setSubiendo(null);
  };
  const mapsUrl = (f: Fac) => (f.lat != null ? `https://www.google.com/maps/dir/?api=1&destination=${f.lat},${f.lng}&travelmode=driving` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${f.direccion}, Chihuahua`)}`);

  return (
    <div className="mx-auto max-w-md space-y-3">
      <input ref={camara} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => conFoto(e.target.files?.[0])} />
      <Card className="space-y-2 p-3">
        <label className="flex items-center justify-between gap-2 text-sm font-semibold text-slate-800">
          ¿Quién eres?
          <select value={yo} onChange={(e) => setYo(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm">
            {REPARTIDORES.map((r) => <option key={r}>{r}</option>)}
          </select>
        </label>
        <p className="text-xs text-slate-500">{misCam.length ? `Responsable del camión ${misCam.join(" y ")}.` : "Hoy no tienes camión asignado. Almacén lo asigna en la ruta."} En la app de verdad entra con su usuario y ve solo lo suyo.</p>
      </Card>

      {misCam.length > 0 && enRuta.length === 0 && porSalir.length === 0 && <Card className="p-4 text-center text-sm text-slate-500">No tienes entregas pendientes. Cuando almacén marque que salió tu camión, aquí te salen.</Card>}

      {enRuta.length > 0 && <p className="text-xs font-bold uppercase tracking-wide text-sky-700">🚚 En reparto · te faltan {enRuta.length} parada(s)</p>}
      {enRuta.map((f, i) => {
        const aviso = avisoDe(f.restr);
        return (
          <Card key={f.id} className="space-y-3 border-2 border-sky-200 p-4">
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-base font-black text-white" style={{ background: COLOR[(f.camion ?? 1) as 1 | 2] }}>{i + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="text-base font-bold text-slate-900">{f.cliente}</p>
                <p className="text-xs text-slate-500">{f.folio} · llega aprox. {f.eta}</p>
                <p className="mt-1 text-sm text-slate-700">{f.direccion}</p>
              </div>
            </div>
            {aviso && <p className="rounded-lg bg-amber-100 px-3 py-2 text-sm font-semibold text-amber-900">⏰ {aviso}</p>}
            {f.noEntregada && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800">Ya se intentó antes: {f.noEntregada.motivo}</p>}
            <details className="text-sm text-slate-700">
              <summary className="cursor-pointer font-semibold">{f.lineas.length} artículo(s)</summary>
              <ul className="mt-1 space-y-0.5 text-xs">{f.lineas.map((l, k) => <li key={k}><b>{l.cantidad} {l.unidad}</b> · {l.descripcion}</li>)}</ul>
            </details>
            <a href={mapsUrl(f)} target="_blank" rel="noreferrer" className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-brand-600 bg-white py-3 text-sm font-bold text-brand-700">🧭 Cómo llegar (Google Maps)</a>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" disabled={subiendo === f.id} onClick={() => tomarFoto(f)} className="rounded-xl bg-brand-600 py-4 text-base font-black text-white shadow active:scale-[0.98] disabled:opacity-60">{subiendo === f.id ? "Guardando…" : "📷 Entregar (foto)"}</button>
              <button type="button" onClick={() => setNo(no?.id === f.id ? null : { id: f.id, motivo: "" })} className={`rounded-xl border-2 py-4 text-base font-black active:scale-[0.98] ${no?.id === f.id ? "border-red-500 bg-red-50 text-red-700" : "border-slate-300 bg-white text-slate-700"}`}>✗ No entregada</button>
            </div>
            {no?.id === f.id && (
              <div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3">
                <p className="text-sm font-semibold text-red-900">¿Por qué no se entregó?</p>
                <div className="flex flex-wrap gap-1.5">
                  {MOTIVOS_REP.map((m) => <button key={m} type="button" onClick={() => setNo({ id: f.id, motivo: m })} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${no.motivo === m ? "border-red-600 bg-red-600 text-white" : "border-slate-300 bg-white text-slate-700"}`}>{m}</button>)}
                </div>
                <Input value={no.motivo} maxLength={200} onChange={(e) => setNo({ id: f.id, motivo: e.target.value })} placeholder="Otro motivo" />
                <div className="grid grid-cols-2 gap-2">
                  <Button type="button" variant="danger" disabled={!no.motivo.trim()} onClick={() => { noSePudo(f, no.motivo.trim(), yo); setNo(null); }}>Guardar</Button>
                  <Button type="button" variant="secondary" onClick={() => setNo(null)}>Cancelar</Button>
                </div>
              </div>
            )}
          </Card>
        );
      })}

      {porSalir.length > 0 && (
        <Card className="space-y-2 p-3">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Tu ruta armada · todavía no sale ({porSalir.length})</p>
          {porSalir.map((f) => {
            const p = paradaDe.get(f.id)!;
            return <p key={f.id} className="text-sm"><b>{p.n}.</b> {aHora(p.llega)} · {f.cliente} {avisoDe(f.restr) && <span className="text-xs text-amber-700">· ⏰ {avisoDe(f.restr)}</span>}</p>;
          })}
          <p className="text-[11px] text-slate-500">Almacén puede cambiarla antes de salir.</p>
        </Card>
      )}

      {hechas.length > 0 && (
        <Card className="space-y-2 p-3">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Lo que marcaste hoy</p>
          {hechas.map((f) => (
            <div key={f.id} className="flex items-center gap-2 text-sm">
              {f.entregadaPor === yo ? <span className="font-bold text-green-700">✓</span> : <span className="font-bold text-red-700">✗</span>}
              <span className="min-w-0 flex-1 truncate">{f.cliente} <span className="text-xs text-slate-500">· {f.entregadaPor === yo ? f.entregadaAt : `${f.noEntregada?.at} · ${f.noEntregada?.motivo}`}</span></span>
              {f.foto && f.entregadaPor === yo && (
                <button type="button" onClick={() => verFoto(f.foto!)}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={f.foto} alt="Foto de la entrega" className="h-9 w-12 rounded object-cover" />
                </button>
              )}
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}

/** El vendedor sube su factura: primero elige el tipo de entrega. */
function Subir({ onSubir, folios }: { onSubir: (f: Nueva) => void; folios: string[] }) {
  const [tipo, setTipo] = useState<Tipo | null>(null);
  const [fecha, setFecha] = useState("");
  const [paq, setPaq] = useState("");
  const [guia, setGuia] = useState("");
  const [leida, setLeida] = useState<FacturaLeida | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [cual, setCual] = useState<"fiscal" | "entrega">("fiscal");
  const [dir, setDir] = useState("");
  const [conRestr, setConRestr] = useState(false);
  const [restr, setRestr] = useState<Restr>({ desde: "", hasta: "", dias: [], nota: "" });
  const [subiendo, setSubiendo] = useState(false);
  const archivo = useRef<HTMLInputElement>(null);

  const leer = async (file: File | undefined) => {
    if (!file) return;
    setLeyendo(true);
    try {
      const f = await leerFacturaPdf(file);
      setLeida(f);
      const c = f.entrega?.direccion ? "entrega" : "fiscal";
      setCual(c);
      setDir((c === "entrega" ? f.entrega!.direccion : f.direccion) ?? "");
      if (!f.folio && !f.lineas.length) toast("No pude leer bien ese PDF: revisa los datos antes de subirla.", "info");
    } catch {
      toast("No pude leer ese PDF. Prueba con otro.", "error");
    }
    setLeyendo(false);
  };
  const limpiar = () => {
    setLeida(null); setDir(""); setTipo(null); setFecha(""); setPaq(""); setGuia(""); setConRestr(false); setRestr({ desde: "", hasta: "", dias: [], nota: "" });
    if (archivo.current) archivo.current.value = "";
  };
  const subir = async () => {
    if (!tipo) return toast("Primero elige el tipo de entrega", "error");
    if (tipo === "despues" && !fecha) return toast("Elige la fecha de entrega", "error");
    if (!leida) return toast("Sube el PDF de la factura", "error");
    if ((tipo === "pronto" || tipo === "despues") && dir.trim().length < 5) return toast("Falta la dirección de entrega", "error");
    setSubiendo(true);
    // Solo se ubica en el mapa lo que va en ruta.
    const enRuta = tipo === "pronto" || tipo === "despues";
    const u = enRuta && dir.trim().length >= 5 ? await ubicarDireccionAction(dir).catch(() => null) : null;
    setSubiendo(false);
    let folio = (leida.folio ?? "").trim() || `SIN-FOLIO-${folios.length + 1}`;
    if (folios.includes(folio)) folio = `${folio} (${folios.filter((x) => x.startsWith(folio)).length + 1})`;
    onSubir({
      folio, cliente: leida.nombreComercial || leida.cliente || leida.razonSocial || "Cliente", direccion: dir.trim(),
      lat: u?.lat ?? null, lng: u?.lng ?? null, exacta: !!u?.exacta, tipo, fecha: tipo === "despues" ? fecha : "",
      paqueteria: tipo === "paqueteria" ? paq.trim() : "", guia: tipo === "paqueteria" ? guia.trim() : "",
      restr: conRestr && (restr.desde || restr.hasta || restr.dias.length || restr.nota.trim()) ? restr : null,
      lineas: leida.lineas.map((l) => ({ clave: l.clave ?? "", descripcion: l.descripcion, cantidad: l.cantidad ?? null, unidad: l.unidad ?? "" })),
    });
    if (tipo === "paqueteria") toast(guia.trim() ? `Factura ${folio} subida con guía: a almacén ya le salió en Paquetería.` : `Factura ${folio} subida SIN guía: almacén no la ve hasta que subas el número de guía.`, guia.trim() ? "success" : "info");
    else if (!enRuta) toast(`Factura ${folio} subida: a almacén ya le salió.`, "success");
    else toast(u ? `Factura ${folio} subida: a almacén ya le salió${tipo === "pronto" ? " en el mapa" : ""}.` : `Factura ${folio} subida. No encontré la dirección en el mapa: almacén la puede ubicar a mano.`, u ? "success" : "info");
    limpiar();
  };

  return (
    <Card className="space-y-4 p-4">
      <h2 className="text-base font-semibold text-slate-900">Subir factura</h2>
      <div className="space-y-2">
        <p className="text-sm font-semibold text-slate-800">1. ¿Cómo se entrega? <span className="text-red-600">*</span></p>
        <div className="grid grid-cols-2 gap-2">
          {TIPOS.map((t) => (
            <button key={t.id} type="button" onClick={() => setTipo(t.id)} className={`rounded-xl border-2 p-3 text-left ${tipo === t.id ? "border-brand-600 bg-brand-50" : "border-slate-200 bg-white hover:border-slate-300"}`}>
              <span className="block text-sm font-bold text-slate-900">{t.icono} {t.titulo}</span>
              <span className="block text-xs text-slate-500">{t.texto}</span>
            </button>
          ))}
        </div>
        {tipo === "despues" && (
          <label className="flex items-center gap-2 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">Fecha de entrega
            <input type="date" min={hoyISO()} value={fecha} onChange={(e) => setFecha(e.target.value)} className="rounded-md border border-slate-300 px-2 py-1.5" />
          </label>
        )}
        {tipo === "paqueteria" && (
          <div className="space-y-2 rounded-lg bg-violet-50 px-3 py-2 text-sm text-violet-950">
            <div className="flex flex-wrap gap-2">
              <Input value={paq} maxLength={40} onChange={(e) => setPaq(e.target.value)} placeholder="Paquetería (ej. Estafeta, Paquetexpress)" className="w-64" />
              <Input value={guia} maxLength={40} onChange={(e) => setGuia(e.target.value)} placeholder="Número de guía" className="w-52" />
            </div>
            <p className="text-xs">{guia.trim() ? "Con la guía puesta le aparece a almacén de inmediato." : "Si todavía no tienes la guía puedes subir la factura, pero almacén NO la verá hasta que pongas el número de guía (lo agregas después en el estatus)."}</p>
          </div>
        )}
      </div>

      <div className="space-y-2">
        <p className="text-sm font-semibold text-slate-800">2. PDF de la factura <span className="font-normal text-slate-500">(en el demo acepta cualquier folio, aunque ya esté subida)</span></p>
        <input ref={archivo} type="file" accept="application/pdf,.pdf" onChange={(e) => leer(e.target.files?.[0])} className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-brand-600 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-white" />
        {leyendo && <p className="text-xs text-slate-500">Leyendo la factura…</p>}
      </div>

      {leida && (
        <>
          <div className="space-y-2 rounded-lg border border-slate-200 p-3 text-sm">
            <p><b>{leida.folio ?? "Sin folio"}</b> · {leida.nombreComercial || leida.cliente || leida.razonSocial || "Cliente"}</p>
            <p className="text-xs font-semibold text-slate-700">¿A dónde se entrega?</p>
            <div className="space-y-1.5">
              {([["fiscal", "Dirección fiscal", leida.direccion ?? ""], ["entrega", "Otro domicilio de entrega (el que viene a la derecha en la factura)", leida.entrega?.direccion ?? ""]] as const).filter(([, , d]) => d).map(([k, t, d]) => (
                <label key={k} className={`flex cursor-pointer items-start gap-2 rounded-md border px-2 py-1.5 text-xs ${cual === k ? "border-brand-600 bg-brand-50" : "border-slate-200"}`}>
                  <input type="radio" name="dir" checked={cual === k} onChange={() => { setCual(k); setDir(d); }} className="mt-0.5" />
                  <span><b>{t}</b><span className="block text-slate-600">{d}</span></span>
                </label>
              ))}
            </div>
            <Input value={dir} maxLength={300} onChange={(e) => setDir(e.target.value)} placeholder="Dirección de entrega" />
            <details className="text-xs text-slate-600">
              <summary className="cursor-pointer font-semibold">{leida.lineas.length} artículo(s)</summary>
              <ul className="mt-1 space-y-0.5">{leida.lineas.map((l, i) => <li key={i}><span className="font-mono text-slate-500">{l.clave}</span> {l.descripcion} · <b>{l.cantidad} {l.unidad}</b></li>)}</ul>
            </details>
          </div>

          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              <input type="checkbox" checked={conRestr} onChange={(e) => setConRestr(e.target.checked)} className="h-4 w-4" />
              3. El cliente tiene restricciones para recibir
            </label>
            {conRestr && (
              <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-1.5">Recibe desde <input type="time" value={restr.desde} onChange={(e) => setRestr({ ...restr, desde: e.target.value })} className="rounded-md border border-slate-300 bg-white px-2 py-1" /></label>
                  <label className="flex items-center gap-1.5">hasta <input type="time" value={restr.hasta} onChange={(e) => setRestr({ ...restr, hasta: e.target.value })} className="rounded-md border border-slate-300 bg-white px-2 py-1" /></label>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">Solo estos días:
                  {DIAS.map((d, i) => i > 0 && (
                    <button key={i} type="button" onClick={() => setRestr({ ...restr, dias: restr.dias.includes(i) ? restr.dias.filter((x) => x !== i) : [...restr.dias, i] })} className={`h-7 w-7 rounded-full border text-xs font-bold ${restr.dias.includes(i) ? "border-amber-700 bg-amber-600 text-white" : "border-slate-300 bg-white text-slate-600"}`}>{d}</button>
                  ))}
                  <span className="text-amber-800">(sin marcar = cualquier día)</span>
                </div>
                <Input value={restr.nota} maxLength={120} onChange={(e) => setRestr({ ...restr, nota: e.target.value })} placeholder="Otra indicación (ej. entrar por caseta 2, pedir a Juan)" />
              </div>
            )}
          </div>
        </>
      )}

      <Button type="button" onClick={subir} loading={subiendo} disabled={!leida}>Subir factura</Button>
    </Card>
  );
}
