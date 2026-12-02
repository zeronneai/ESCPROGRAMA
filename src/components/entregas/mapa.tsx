"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

export interface Marca {
  id: string;
  lat: number;
  lng: number;
  /** Texto dentro del punto (numero de parada, folio corto...). */
  texto: string;
  color: string;
  titulo?: string;
  /** Recuadro junto al punto (restriccion del cliente). */
  aviso?: string | null;
  apagado?: boolean;
}
export interface Trazo { color: string; puntos: { lat: number; lng: number }[] }

const T = 256;
const px = (lat: number, lng: number, z: number) => {
  const w = T * 2 ** z;
  const s = Math.sin((lat * Math.PI) / 180);
  return { x: ((lng + 180) / 360) * w, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * w };
};
const geo = (x: number, y: number, z: number) => {
  const w = T * 2 ** z;
  const n = Math.PI - (2 * Math.PI * y) / w;
  return { lat: (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))), lng: (x / w) * 360 - 180 };
};

/**
 * Mapa de calles (OpenStreetMap) sin librerias: se arrastra, tiene zoom y dibuja puntos y rutas.
 * `onPick` (opcional): al hacer click en el mapa regresa la coordenada (para ubicar una direccion a mano).
 */
export function Mapa({ centro, marcas, trazos = [], base, onPick, alto = 520, children }: {
  centro: { lat: number; lng: number };
  marcas: Marca[];
  trazos?: Trazo[];
  base?: { lat: number; lng: number; titulo: string };
  onPick?: ((p: { lat: number; lng: number }) => void) | null;
  alto?: number;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [ancho, setAncho] = useState(700);
  const [z, setZ] = useState(12);
  const [c, setC] = useState(centro);
  const arrastre = useRef<{ x: number; y: number; cx: number; cy: number; movio: boolean } | null>(null);
  const [abierta, setAbierta] = useState<string | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const o = new ResizeObserver((e) => setAncho(Math.max(280, Math.round(e[0].contentRect.width))));
    o.observe(ref.current);
    return () => o.disconnect();
  }, []);

  const cp = px(c.lat, c.lng, z);
  const x0 = cp.x - ancho / 2;
  const y0 = cp.y - alto / 2;
  const pos = (lat: number, lng: number) => {
    const p = px(lat, lng, z);
    return { x: p.x - x0, y: p.y - y0 };
  };
  const teselas: { k: string; x: number; y: number; url: string }[] = [];
  const max = 2 ** z;
  for (let tx = Math.floor(x0 / T); tx <= Math.floor((x0 + ancho) / T); tx++) {
    for (let ty = Math.floor(y0 / T); ty <= Math.floor((y0 + alto) / T); ty++) {
      if (ty < 0 || ty >= max) continue;
      const xx = ((tx % max) + max) % max;
      teselas.push({ k: `${z}/${tx}/${ty}`, x: tx * T - x0, y: ty * T - y0, url: `https://tile.openstreetmap.org/${z}/${xx}/${ty}.png` });
    }
  }
  const zoom = (d: number) => setZ((v) => Math.min(17, Math.max(10, v + d)));
  // Zoom con la rueda del mouse hacia donde esta el cursor. Listener nativo (no pasivo) para que la pagina
  // no se mueva mientras el mouse esta sobre el mapa.
  const vista = useRef({ z, c, ancho, alto });
  vista.current = { z, c, ancho, alto };
  const ultimaRueda = useRef(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rueda = (e: WheelEvent) => {
      e.preventDefault();
      const ahora = Date.now();
      // Un touchpad manda muchos eventos seguidos: un paso de zoom cada 180 ms.
      if (ahora - ultimaRueda.current < 180 || Math.abs(e.deltaY) < 2) return;
      ultimaRueda.current = ahora;
      const v = vista.current;
      const nz = Math.min(17, Math.max(10, v.z + (e.deltaY < 0 ? 1 : -1)));
      if (nz === v.z) return;
      const r = el.getBoundingClientRect();
      const mx = e.clientX - r.left - v.ancho / 2;
      const my = e.clientY - r.top - v.alto / 2;
      // El punto bajo el cursor se queda bajo el cursor.
      const cp0 = px(v.c.lat, v.c.lng, v.z);
      const bajo = geo(cp0.x + mx, cp0.y + my, v.z);
      const b1 = px(bajo.lat, bajo.lng, nz);
      setC(geo(b1.x - mx, b1.y - my, nz));
      setZ(nz);
    };
    el.addEventListener("wheel", rueda, { passive: false });
    return () => el.removeEventListener("wheel", rueda);
  }, []);
  /** Encuadra todos los puntos. */
  const encuadrar = () => {
    const ps = [...marcas, ...(base ? [base] : [])];
    if (!ps.length) return;
    const lats = ps.map((p) => p.lat), lngs = ps.map((p) => p.lng);
    const nc = { lat: (Math.min(...lats) + Math.max(...lats)) / 2, lng: (Math.min(...lngs) + Math.max(...lngs)) / 2 };
    let nz = 16;
    for (; nz > 10; nz--) {
      const a = px(Math.max(...lats), Math.min(...lngs), nz), b = px(Math.min(...lats), Math.max(...lngs), nz);
      if (b.x - a.x < ancho - 110 && b.y - a.y < alto - 110) break;
    }
    setC(nc);
    setZ(nz);
  };

  return (
    <div
      ref={ref}
      className={`relative select-none overflow-hidden rounded-xl border border-slate-300 bg-slate-200 ${onPick ? "cursor-crosshair" : "cursor-grab active:cursor-grabbing"}`}
      style={{ height: alto, touchAction: "none" }}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest("[data-nomapa]")) return;
        arrastre.current = { x: e.clientX, y: e.clientY, cx: cp.x, cy: cp.y, movio: false };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const a = arrastre.current;
        if (!a) return;
        const dx = e.clientX - a.x, dy = e.clientY - a.y;
        if (Math.abs(dx) + Math.abs(dy) > 4) a.movio = true;
        if (a.movio) setC(geo(a.cx - dx, a.cy - dy, z));
      }}
      onPointerUp={(e) => {
        const a = arrastre.current;
        arrastre.current = null;
        if (!a || a.movio) return;
        setAbierta(null);
        if (onPick && ref.current) {
          const r = ref.current.getBoundingClientRect();
          onPick(geo(x0 + e.clientX - r.left, y0 + e.clientY - r.top, z));
        }
      }}
    >
      {teselas.map((t) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={t.k} src={t.url} alt="" draggable={false} width={T} height={T} className="pointer-events-none absolute max-w-none" style={{ left: t.x, top: t.y }} />
      ))}
      <svg className="pointer-events-none absolute inset-0" width={ancho} height={alto}>
        {trazos.map((t, i) => {
          const pts = t.puntos.map((p) => pos(p.lat, p.lng));
          return (
            <g key={i}>
              <polyline points={pts.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke="white" strokeWidth={7} strokeLinecap="round" strokeLinejoin="round" opacity={0.85} />
              <polyline points={pts.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke={t.color} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />
              {pts.slice(0, -1).map((p, j) => {
                const q = pts[j + 1];
                const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
                const ang = (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI;
                return Math.hypot(q.x - p.x, q.y - p.y) > 46 ? <path key={j} d="M-6,-5 L6,0 L-6,5 Z" fill={t.color} stroke="white" strokeWidth={1} transform={`translate(${mx},${my}) rotate(${ang})`} /> : null;
              })}
            </g>
          );
        })}
      </svg>
      {base && (() => {
        const p = pos(base.lat, base.lng);
        return (
          <div className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2" style={{ left: p.x, top: p.y }}>
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border-2 border-white bg-slate-900 text-[10px] font-black text-white shadow-lg">ESC</div>
            <div className="absolute left-1/2 top-full mt-0.5 -translate-x-1/2 whitespace-nowrap rounded bg-slate-900/90 px-1.5 py-0.5 text-[10px] font-semibold text-white">{base.titulo}</div>
          </div>
        );
      })()}
      {marcas.map((m) => {
        const p = pos(m.lat, m.lng);
        if (p.x < -40 || p.y < -40 || p.x > ancho + 40 || p.y > alto + 40) return null;
        return (
          <div key={m.id} data-nomapa className="absolute" style={{ left: p.x, top: p.y, zIndex: abierta === m.id ? 30 : m.apagado ? 5 : 10 }}>
            <button
              type="button"
              onClick={() => setAbierta(abierta === m.id ? null : m.id)}
              title={m.titulo}
              className={`absolute flex h-8 min-w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white px-1.5 text-xs font-black text-white shadow-lg transition-transform hover:scale-110 ${m.apagado ? "opacity-60" : ""}`}
              style={{ background: m.color }}
            >
              {m.texto}
            </button>
            {m.aviso && abierta !== m.id && (
              <div className="pointer-events-none absolute left-4 top-[-30px] max-w-[190px] whitespace-nowrap rounded-md border border-amber-400 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold leading-tight text-amber-900 shadow">
                ⏰ {m.aviso}
              </div>
            )}
            {abierta === m.id && (
              <div className="absolute left-5 top-[-14px] w-56 cursor-default rounded-lg border border-slate-300 bg-white p-2 text-xs text-slate-700 shadow-xl">
                <p className="font-bold text-slate-900">{m.titulo}</p>
                {m.aviso && <p className="mt-1 rounded bg-amber-50 px-1.5 py-1 font-semibold text-amber-900">⏰ {m.aviso}</p>}
              </div>
            )}
          </div>
        );
      })}
      <div data-nomapa className="absolute right-2 top-2 flex flex-col overflow-hidden rounded-lg border border-slate-300 bg-white text-lg font-bold shadow">
        <button type="button" onClick={() => zoom(1)} className="h-9 w-9 hover:bg-slate-100" aria-label="Acercar">+</button>
        <button type="button" onClick={() => zoom(-1)} className="h-9 w-9 border-t border-slate-200 hover:bg-slate-100" aria-label="Alejar">−</button>
        <button type="button" onClick={encuadrar} className="h-9 w-9 border-t border-slate-200 text-sm hover:bg-slate-100" aria-label="Ver todos los puntos" title="Ver todos los puntos">⤢</button>
      </div>
      {children && <div data-nomapa className="absolute left-2 top-2 max-w-[70%]">{children}</div>}
      <div className="pointer-events-none absolute bottom-0 right-0 bg-white/80 px-1.5 py-0.5 text-[10px] text-slate-600">© OpenStreetMap</div>
    </div>
  );
}
