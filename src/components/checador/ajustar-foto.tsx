"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const V = 280; // lado del recuadro en pantalla
const SALIDA = 480; // lado de la foto que se guarda

/**
 * Ajustar la foto del gafete antes de guardarla: arrastrar para acomodar, acercar o alejar, girar.
 * El circulo es lo que sale en el gafete.
 */
export function AjustarFoto({ file, onListo, onCancelar }: { file: File; onListo: (dataUrl: string) => void | Promise<void>; onCancelar: () => void }) {
  const lienzo = useRef<HTMLCanvasElement>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [giro, setGiro] = useState(0); // 0, 90, 180, 270
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [guardando, setGuardando] = useState(false);
  const arrastre = useRef<{ x: number; y: number; px: number; py: number } | null>(null);

  useEffect(() => {
    let vivo = true;
    const url = URL.createObjectURL(file);
    const i = new Image();
    i.onload = () => { if (vivo) { setError(null); setImg(i); } };
    i.onerror = () => { if (vivo) setError("No se pudo leer esa imagen. Prueba con una foto JPG o PNG."); };
    i.src = url;
    return () => { vivo = false; URL.revokeObjectURL(url); };
  }, [file]);

  // Medidas de la imagen ya girada y escala para que siempre cubra el recuadro.
  const medidas = useCallback(() => {
    if (!img) return null;
    const lado = giro % 180 === 0;
    const w = lado ? img.naturalWidth : img.naturalHeight;
    const h = lado ? img.naturalHeight : img.naturalWidth;
    const s = (V / Math.min(w, h)) * zoom;
    return { w, h, s };
  }, [img, giro, zoom]);

  const limitar = useCallback(
    (p: { x: number; y: number }) => {
      const m = medidas();
      if (!m) return p;
      const mx = Math.max(0, (m.w * m.s - V) / 2);
      const my = Math.max(0, (m.h * m.s - V) / 2);
      return { x: Math.max(-mx, Math.min(mx, p.x)), y: Math.max(-my, Math.min(my, p.y)) };
    },
    [medidas],
  );

  useEffect(() => setPos((p) => limitar(p)), [zoom, giro, limitar]);

  const dibujar = useCallback(
    (c: HTMLCanvasElement, lado: number) => {
      const m = medidas();
      if (!img || !m) return;
      const k = lado / V;
      const ctx = c.getContext("2d")!;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, lado, lado);
      ctx.translate(lado / 2 + pos.x * k, lado / 2 + pos.y * k);
      ctx.rotate((giro * Math.PI) / 180);
      const s = (V / Math.min(m.w, m.h)) * zoom * k;
      ctx.scale(s, s);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    },
    [img, medidas, pos, giro, zoom],
  );

  useEffect(() => {
    if (lienzo.current) dibujar(lienzo.current, V * 2);
  }, [dibujar]);

  const guardar = async () => {
    const c = document.createElement("canvas");
    c.width = SALIDA;
    c.height = SALIDA;
    dibujar(c, SALIDA);
    setGuardando(true);
    try {
      await onListo(c.toDataURL("image/jpeg", 0.88));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Ajustar foto">
      <div className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-5 shadow-2xl">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Ajusta tu foto</h2>
          <p className="text-sm text-slate-600">Arrastra la foto para acomodarla y usa la barra para acercar. Lo que queda dentro del círculo es lo que sale en el gafete.</p>
        </div>
        {error ? (
          <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>
        ) : (
          <div
            className="relative mx-auto touch-none select-none overflow-hidden rounded-xl bg-slate-200"
            style={{ width: V, height: V, cursor: arrastre.current ? "grabbing" : "grab" }}
            onPointerDown={(e) => {
              (e.target as HTMLElement).setPointerCapture(e.pointerId);
              arrastre.current = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y };
            }}
            onPointerMove={(e) => {
              const a = arrastre.current;
              if (a) setPos(limitar({ x: a.px + e.clientX - a.x, y: a.py + e.clientY - a.y }));
            }}
            onPointerUp={() => (arrastre.current = null)}
            onPointerCancel={() => (arrastre.current = null)}
            onWheel={(e) => setZoom((z) => Math.max(1, Math.min(4, z - e.deltaY * 0.002)))}
          >
            <canvas ref={lienzo} width={V * 2} height={V * 2} style={{ width: V, height: V }} />
            {/* Mascara: fuera del circulo se ve oscuro */}
            <div className="pointer-events-none absolute inset-0" style={{ background: "radial-gradient(circle at center, transparent 0, transparent 139px, rgba(15,23,42,0.55) 140px)" }} />
            <div className="pointer-events-none absolute inset-0 m-auto rounded-full ring-4 ring-white/90" style={{ width: V, height: V }} />
            {!img && <div className="absolute inset-0 animate-pulse bg-slate-200" />}
          </div>
        )}
        <div className="space-y-3">
          <label className="flex items-center gap-3 text-sm text-slate-700">
            <span aria-hidden>➖</span>
            <input type="range" min={1} max={4} step={0.01} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} className="flex-1 accent-brand-600" aria-label="Acercar o alejar" disabled={!img} />
            <span aria-hidden>➕</span>
          </label>
          <div className="flex flex-wrap justify-center gap-2 text-sm">
            <button type="button" disabled={!img} onClick={() => setGiro((g) => (g + 270) % 360)} className="rounded-md border border-slate-300 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50">↺ Girar</button>
            <button type="button" disabled={!img} onClick={() => setGiro((g) => (g + 90) % 360)} className="rounded-md border border-slate-300 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50">↻ Girar</button>
            <button type="button" disabled={!img} onClick={() => { setZoom(1); setGiro(0); setPos({ x: 0, y: 0 }); }} className="rounded-md border border-slate-300 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50">Volver a centrar</button>
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
          <button type="button" onClick={onCancelar} disabled={guardando} className="rounded-md px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100">Cancelar</button>
          <button type="button" onClick={() => void guardar()} disabled={!img || guardando} className="rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
            {guardando ? "Guardando…" : "✓ Usar esta foto"}
          </button>
        </div>
      </div>
    </div>
  );
}
