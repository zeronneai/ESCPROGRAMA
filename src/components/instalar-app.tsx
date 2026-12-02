"use client";

import { useEffect, useState } from "react";

type Aviso = { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
declare global {
  interface Window { __escInstalar?: Aviso | null }
}

/** Registra el service worker y guarda el aviso de instalacion de Android/Chrome (llega antes de que se pinte el boton). */
export function RegistrarApp() {
  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    const guardar = (e: Event) => {
      e.preventDefault();
      window.__escInstalar = e as unknown as Aviso;
      window.dispatchEvent(new Event("esc-instalar"));
    };
    const instalada = () => {
      window.__escInstalar = null;
      window.dispatchEvent(new Event("esc-instalar"));
    };
    window.addEventListener("beforeinstallprompt", guardar);
    window.addEventListener("appinstalled", instalada);
    return () => {
      window.removeEventListener("beforeinstallprompt", guardar);
      window.removeEventListener("appinstalled", instalada);
    };
  }, []);
  return null;
}

type So = "ios" | "android" | "otro";
const soDe = (): So => {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  if (/Android/i.test(ua)) return "android";
  return "otro";
};

/**
 * Boton grande para instalar ESC One en el celular. En Android (Chrome) abre el aviso de instalar;
 * en iPhone explica los 2 pasos de Safari (Apple no deja instalar con un boton); en la compu, igual con Chrome o Edge.
 */
export function InstalarApp({ para, className = "", variante = "grande" }: { para?: string; className?: string; variante?: "grande" | "compacto" | "ancho" }) {
  const [so, setSo] = useState<So>("otro");
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [yaEsApp, setYaEsApp] = useState(false);
  const [ayuda, setAyuda] = useState(false);

  useEffect(() => {
    setSo(soDe());
    setYaEsApp(window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true);
    const leer = () => setAviso(window.__escInstalar ?? null);
    leer();
    window.addEventListener("esc-instalar", leer);
    return () => window.removeEventListener("esc-instalar", leer);
  }, []);

  const instalar = async () => {
    if (aviso) {
      await aviso.prompt();
      const r = await aviso.userChoice.catch(() => null);
      if (r?.outcome === "accepted") window.__escInstalar = null;
      setAviso(window.__escInstalar ?? null);
      return;
    }
    setAyuda(true);
  };

  if (yaEsApp) return variante === "grande" ? <span className={`inline-flex items-center gap-1.5 rounded-xl bg-green-100 px-3 py-2 text-xs font-bold text-green-800 ${className}`}>✓ Ya estás en la app</span> : null;

  return (
    <>
      {variante === "compacto" ? (
        <button type="button" onClick={instalar} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-slate-900 px-3 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-slate-800 active:scale-[0.97] ${className}`}>
          <span aria-hidden>📲</span>Instalar app
        </button>
      ) : variante === "ancho" ? (
        <button type="button" onClick={instalar} className={`flex w-full items-center gap-3 rounded-2xl bg-slate-900 px-4 py-3.5 text-left text-white shadow-md hover:bg-slate-800 active:scale-[0.99] ${className}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icon-192.png" alt="" width={40} height={40} className="rounded-xl bg-white" />
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block text-base font-bold">📲 Instalar app en tu celular</span>
            <span className="block text-xs text-white/75">{para ?? "Queda en tu pantalla de inicio, se abre como app"}</span>
          </span>
        </button>
      ) : (
        <button type="button" onClick={instalar} className={`inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-bold text-white shadow-md hover:bg-slate-800 active:scale-[0.98] ${className}`}>
          <span aria-hidden className="text-lg leading-none">📲</span>
          <span className="text-left leading-tight">Instalar app{para && <span className="block text-[10px] font-semibold opacity-75">{para}</span>}</span>
        </button>
      )}
      {ayuda && (
        <div className="fixed inset-0 z-[100] flex items-end justify-center bg-slate-900/60 p-3 sm:items-center" onClick={() => setAyuda(false)}>
          <div className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-5 text-slate-800 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/icon-192.png" alt="" width={48} height={48} className="rounded-xl border border-slate-200" />
              <div>
                <p className="text-base font-bold">Instalar ESC One{para ? ` · ${para}` : ""}</p>
                <p className="text-xs text-slate-500">Queda como app en tu pantalla de inicio, sin tienda.</p>
              </div>
            </div>
            {so === "ios" && (
              <ol className="space-y-3 text-sm">
                <li className="flex gap-3"><b className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs text-white">1</b><span>Ábrelo en <b>Safari</b> y toca el botón <b>Compartir</b> <span className="inline-block rounded border border-slate-300 px-1 text-xs">⬆︎</span> (abajo en iPhone, arriba en iPad).</span></li>
                <li className="flex gap-3"><b className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs text-white">2</b><span>Baja y toca <b>“Agregar a inicio”</b>, luego <b>“Agregar”</b>.</span></li>
                <li className="flex gap-3"><b className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs text-white">3</b><span>Abre <b>ESC One</b> desde tu pantalla de inicio e inicia sesión.</span></li>
              </ol>
            )}
            {so === "android" && (
              <ol className="space-y-3 text-sm">
                <li className="flex gap-3"><b className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs text-white">1</b><span>Ábrelo en <b>Chrome</b> y toca el menú <b>⋮</b> (arriba a la derecha).</span></li>
                <li className="flex gap-3"><b className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs text-white">2</b><span>Toca <b>“Instalar app”</b> o <b>“Agregar a la pantalla principal”</b> y confirma.</span></li>
                <li className="flex gap-3"><b className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs text-white">3</b><span>Abre <b>ESC One</b> desde tus apps e inicia sesión.</span></li>
              </ol>
            )}
            {so === "otro" && (
              <div className="space-y-2 text-sm">
                <p><b>En el celular:</b> abre esta misma página en el celular (Chrome en Android, Safari en iPhone) y pícale a este botón.</p>
                <p><b>En la compu:</b> en Chrome o Edge, pícale al ícono de instalar <span className="inline-block rounded border border-slate-300 px-1 text-xs">⊕</span> al final de la barra de direcciones.</p>
                <p className="rounded-lg bg-slate-100 px-2 py-1.5 text-center font-mono text-xs">{typeof window !== "undefined" ? window.location.origin : ""}</p>
              </div>
            )}
            <button type="button" onClick={() => setAyuda(false)} className="w-full rounded-xl bg-brand-600 py-3 text-sm font-bold text-white">Entendido</button>
          </div>
        </div>
      )}
    </>
  );
}
