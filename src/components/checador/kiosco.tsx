"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { beep } from "@/components/almacen/escaner";
import { cargarRostro, detectar } from "@/lib/rostro";
import { createClient } from "@/lib/supabase/client";

type Modo = "inicio" | "qr" | "rostro" | "registrar";
interface Resultado { ok: boolean; nombre?: string; tipo?: "entrada" | "salida"; at?: string; repetida?: boolean; rostro?: boolean; error?: string; token?: string; metodo?: "qr" | "rostro" }
interface Hoy { nombre: string; tipo: string; metodo: string; at: string }

const ZONA = "America/Chihuahua";
const hora = (s: string | Date, seg = false) => new Date(s).toLocaleTimeString("es-MX", { timeZone: ZONA, hour: "2-digit", minute: "2-digit", ...(seg ? { second: "2-digit" } : {}) });

/** Camara frontal o trasera, mostrada hasta que ya esta estable (el iPhone "brinca" al arrancar). */
function useCamara(activa: boolean, frente: boolean) {
  const video = useRef<HTMLVideoElement>(null);
  const [lista, setLista] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!activa) return;
    let vivo = true;
    let stream: MediaStream | null = null;
    setLista(false);
    setError(null);
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: { ideal: frente ? "user" : "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
      .then(async (s) => {
        if (!vivo) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        const v = video.current;
        if (!v) return;
        v.srcObject = s;
        await v.play().catch(() => undefined);
        let previo = "", iguales = 0;
        const inicio = Date.now();
        while (vivo && Date.now() - inicio < 2500) {
          const a = `${v.videoWidth}x${v.videoHeight}`;
          iguales = a === previo && v.videoWidth > 0 ? iguales + 1 : 0;
          previo = a;
          if (iguales >= 4 && v.currentTime > 0.5) break;
          await new Promise((ok) => setTimeout(ok, 100));
        }
        if (vivo) setLista(true);
      })
      .catch((e: Error) => setError(e?.name === "NotAllowedError" ? "Da permiso de usar la cámara en el navegador." : "No se pudo abrir la cámara."));
    if (!navigator.mediaDevices) setError("Este navegador no deja usar la cámara (se necesita https).");
    return () => {
      vivo = false;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [activa, frente]);
  return { video, lista, error };
}

/**
 * Checador (pantalla sin sesion, para un celular o tableta en la entrada): se checa con el QR del gafete o con
 * el rostro. Despues de checar con el gafete, la persona puede registrar su rostro para cuando lo olvide.
 */
export function KioscoChecador() {
  // El cliente se crea en el navegador (no al armar la pagina en el servidor).
  const sb = useRef<ReturnType<typeof createClient> | null>(null);
  const supabase = useMemo(() => ({ rpc: (f: string, a?: Record<string, unknown>) => (sb.current ??= createClient()).rpc(f, a) }), []);
  const [modo, setModo] = useState<Modo>("inicio");
  const [frente, setFrente] = useState(true);
  const [res, setRes] = useState<Resultado | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [hoy, setHoy] = useState<Hoy[]>([]);
  const [reloj, setReloj] = useState<Date | null>(null);
  const [progreso, setProgreso] = useState(0);
  const ocupado = useRef(false);
  const cam = useCamara(modo === "qr" || modo === "rostro" || modo === "registrar", frente);

  const cargarHoy = useCallback(async () => {
    const { data } = await supabase.rpc("checador_hoy");
    setHoy((data ?? []) as Hoy[]);
  }, [supabase]);
  useEffect(() => {
    setReloj(new Date());
    const t = setInterval(() => setReloj(new Date()), 1000);
    void cargarHoy();
    return () => clearInterval(t);
  }, [cargarHoy]);
  useEffect(() => {
    if (modo === "rostro" || modo === "registrar") void cargarRostro().catch(() => setAviso("No cargó el reconocimiento de rostro."));
  }, [modo]);

  const mostrar = useCallback((r: Resultado) => {
    beep(r.ok);
    setRes(r);
    setModo("inicio");
    setAviso(null);
    void cargarHoy();
  }, [cargarHoy]);

  // Regresa solo al inicio despues de unos segundos (salvo que vaya a registrar su rostro).
  useEffect(() => {
    if (!res) return;
    const t = setTimeout(() => setRes(null), res.ok && res.metodo === "qr" && !res.rostro ? 15000 : 6000);
    return () => clearTimeout(t);
  }, [res]);

  // ---- QR
  useEffect(() => {
    if (modo !== "qr" || !cam.lista) return;
    let vivo = true;
    let timer: number | undefined;
    (async () => {
      const { BrowserQRCodeReader } = await import("@zxing/browser");
      const reader = new BrowserQRCodeReader();
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      const leer = async () => {
        if (!vivo) return;
        const v = cam.video.current;
        if (v?.videoWidth && !ocupado.current) {
          const lado = Math.min(v.videoWidth, v.videoHeight) * 0.8;
          const px = Math.min(720, Math.round(lado));
          canvas.width = px;
          canvas.height = px;
          ctx.drawImage(v, (v.videoWidth - lado) / 2, (v.videoHeight - lado) / 2, lado, lado, 0, 0, px, px);
          let t: string | null = null;
          try { t = reader.decodeFromCanvas(canvas).getText(); } catch { t = null; }
          if (t && /^ESC-CHK:/i.test(t)) {
            ocupado.current = true;
            const { data, error } = await supabase.rpc("checador_qr", { p_token: t });
            ocupado.current = false;
            if (!vivo) return;
            const d = (data ?? {}) as Resultado;
            if (error || d.error) mostrar({ ok: false, error: d.error ?? "No se pudo registrar. Revisa el internet." });
            else mostrar({ ...d, ok: true, metodo: "qr", token: t });
            return;
          }
          if (t) setAviso("Ese código no es un gafete de ESC.");
        }
        timer = window.setTimeout(leer, 160);
      };
      void leer();
    })();
    return () => { vivo = false; window.clearTimeout(timer); };
  }, [modo, cam.lista, cam.video, supabase, mostrar]);

  // ---- Rostro: 3 huellas seguidas de un rostro centrado, promedio, y la base dice quien es.
  useEffect(() => {
    if (modo !== "rostro" || !cam.lista) return;
    let vivo = true;
    (async () => {
      const f = await cargarRostro().catch(() => null);
      if (!f) return;
      const huellas: Float32Array[] = [];
      const inicio = Date.now();
      while (vivo && Date.now() - inicio < 20000) {
        const v = cam.video.current;
        const d = v ? await detectar(f, v, "completo").catch(() => null) : null;
        if (!vivo) return;
        if (d?.descriptor && d.score > 0.7 && d.caja.w > (v!.videoWidth || 1) * 0.18) {
          huellas.push(d.descriptor);
          setProgreso(huellas.length / 3);
          setAviso(null);
          if (huellas.length >= 3) break;
        } else setAviso(d ? "Acércate un poco y mira a la cámara" : "Pon tu cara frente a la cámara");
        await new Promise((ok) => setTimeout(ok, 120));
      }
      if (!vivo) return;
      if (huellas.length < 3) return mostrar({ ok: false, error: "No vi bien tu rostro. Intenta de nuevo o usa tu gafete." });
      const prom = Array.from({ length: 128 }, (_, i) => huellas.reduce((a, h) => a + h[i], 0) / huellas.length);
      const { data, error } = await supabase.rpc("checador_rostro", { p_desc: prom });
      if (!vivo) return;
      const d = (data ?? {}) as Resultado;
      if (error || d.error) mostrar({ ok: false, error: d.error ?? "No se pudo registrar. Revisa el internet." });
      else mostrar({ ...d, ok: true, metodo: "rostro" });
    })();
    return () => { vivo = false; setProgreso(0); };
  }, [modo, cam.lista, cam.video, supabase, mostrar]);

  // ---- Registrar rostro (despues de checar con el QR): 5 muestras con pequenos giros.
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    if (modo !== "registrar" || !cam.lista || !token) return;
    let vivo = true;
    (async () => {
      const f = await cargarRostro().catch(() => null);
      if (!f) return;
      const pasos = ["Mira de frente", "Gira un poquito a tu izquierda", "Gira un poquito a tu derecha", "Sube un poco la barbilla", "Otra vez de frente"];
      const muestras: number[][] = [];
      for (const p of pasos) {
        setAviso(p);
        await new Promise((ok) => setTimeout(ok, 900));
        let d = null;
        for (let k = 0; k < 25 && vivo && !d; k++) {
          const v = cam.video.current;
          const x = v ? await detectar(f, v, "completo").catch(() => null) : null;
          if (x?.descriptor && x.score > 0.7) d = x;
          else await new Promise((ok) => setTimeout(ok, 120));
        }
        if (!vivo) return;
        if (d?.descriptor) {
          muestras.push(Array.from(d.descriptor));
          setProgreso(muestras.length / pasos.length);
        }
      }
      if (muestras.length < 3) return mostrar({ ok: false, error: "No vi bien tu rostro. Intenta registrarlo otra vez." });
      const { data, error } = await supabase.rpc("checador_registrar_rostro", { p_token: token, p_descs: muestras });
      if (!vivo) return;
      const r = (data ?? {}) as { ok?: boolean; nombre?: string; error?: string };
      if (error || !r.ok) mostrar({ ok: false, error: r.error ?? "No se pudo guardar tu rostro." });
      else { beep(true); setRes({ ok: true, nombre: r.nombre, rostro: true, metodo: "rostro", error: undefined, tipo: undefined }); setModo("inicio"); setAviso("¡Listo! La próxima vez puedes checar con tu rostro."); }
    })();
    return () => { vivo = false; setProgreso(0); };
  }, [modo, cam.lista, cam.video, token, supabase, mostrar]);

  const pantallaCompleta = () => document.documentElement.requestFullscreen?.().catch(() => undefined);
  const enCamara = modo !== "inicio";

  return (
    <main className="flex min-h-screen flex-col bg-gradient-to-b from-[#0b1f4d] via-[#123a8a] to-[#1d4ed8] text-white">
      <header className="flex items-center justify-between px-5 py-4">
        <div className="rounded-xl bg-white px-3 py-1.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-esc.png" alt="ESC" className="h-8 w-auto" />
        </div>
        <button type="button" onClick={pantallaCompleta} className="text-right" title="Pantalla completa">
          <p className="text-4xl font-black tabular-nums sm:text-5xl">{reloj ? hora(reloj, true) : "--:--"}</p>
          <p className="text-sm text-blue-100 first-letter:uppercase">{reloj?.toLocaleDateString("es-MX", { timeZone: ZONA, weekday: "long", day: "numeric", month: "long" })}</p>
        </button>
      </header>

      <section className="flex flex-1 flex-col items-center justify-center gap-6 px-5 pb-6">
        {res && !enCamara ? (
          <div className={`w-full max-w-xl rounded-3xl p-8 text-center shadow-2xl ${res.ok ? "bg-white text-slate-900" : "bg-red-600 text-white"}`}>
            {res.ok ? (
              <>
                <p className={`text-7xl ${res.tipo === "salida" ? "text-slate-500" : "text-green-600"}`}>{res.tipo ? "✓" : "🙂"}</p>
                <p className="mt-2 text-3xl font-black sm:text-4xl">{res.nombre}</p>
                {res.tipo && (
                  <p className={`mt-2 text-2xl font-bold ${res.tipo === "entrada" ? "text-green-700" : "text-slate-600"}`}>
                    {res.repetida ? `Ya habías checado tu ${res.tipo} a las ${hora(res.at!)}` : `${res.tipo === "entrada" ? "Entrada" : "Salida"} registrada · ${hora(res.at!)}`}
                  </p>
                )}
                {aviso && <p className="mt-2 text-lg text-slate-600">{aviso}</p>}
                {res.metodo === "qr" && !res.rostro && res.token && (
                  <button type="button" onClick={() => { setToken(res.token!); setRes(null); setModo("registrar"); }} className="mt-6 w-full rounded-2xl bg-brand-600 px-5 py-4 text-xl font-bold text-white hover:bg-brand-700">
                    🙂 Registrar mi rostro (para cuando olvide el gafete)
                  </button>
                )}
                <button type="button" onClick={() => setRes(null)} className="mt-4 text-sm text-slate-500 underline">Listo</button>
              </>
            ) : (
              <>
                <p className="text-6xl">✕</p>
                <p className="mt-2 text-2xl font-bold">{res.error}</p>
                <button type="button" onClick={() => setRes(null)} className="mt-5 rounded-xl bg-white/20 px-5 py-2 font-semibold">Intentar otra vez</button>
              </>
            )}
          </div>
        ) : enCamara ? (
          <div className="w-full max-w-xl space-y-3">
            <p className="text-center text-2xl font-bold">
              {modo === "qr" ? "Enseña el QR de tu gafete a la cámara" : modo === "rostro" ? "Mira a la cámara" : "Registrando tu rostro"}
            </p>
            <div className="relative aspect-[3/4] w-full overflow-hidden rounded-3xl bg-black shadow-2xl sm:aspect-video">
              <video ref={cam.video} muted playsInline className={`h-full w-full object-cover transition-opacity ${cam.lista ? "opacity-100" : "opacity-0"} ${frente ? "-scale-x-100" : ""}`} />
              {!cam.lista && !cam.error && <p className="absolute inset-0 flex items-center justify-center text-blue-100">Abriendo la cámara…</p>}
              {cam.error && <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-lg">{cam.error}</p>}
              {modo === "qr" && cam.lista && <div className="pointer-events-none absolute left-1/2 top-1/2 aspect-square w-[62%] -translate-x-1/2 -translate-y-1/2 rounded-3xl border-4 border-white/85" />}
              {(modo === "rostro" || modo === "registrar") && cam.lista && <div className="pointer-events-none absolute left-1/2 top-1/2 h-[62%] w-[46%] -translate-x-1/2 -translate-y-1/2 rounded-[50%] border-4 border-white/85" />}
              {progreso > 0 && <div className="absolute inset-x-0 bottom-0 h-2 bg-white/20"><div className="h-full bg-green-400 transition-all" style={{ width: `${progreso * 100}%` }} /></div>}
            </div>
            {aviso && <p className="text-center text-lg font-semibold text-amber-200">{aviso}</p>}
            <div className="flex justify-center gap-3">
              <button type="button" onClick={() => { setModo("inicio"); setAviso(null); }} className="rounded-xl bg-white/15 px-5 py-3 font-semibold hover:bg-white/25">← Regresar</button>
              <button type="button" onClick={() => setFrente((x) => !x)} className="rounded-xl bg-white/15 px-5 py-3 font-semibold hover:bg-white/25">🔄 Cambiar cámara</button>
            </div>
          </div>
        ) : (
          <div className="grid w-full max-w-2xl gap-4 sm:grid-cols-2">
            <button type="button" onClick={() => { setRes(null); setAviso(null); setModo("qr"); }} className="flex flex-col items-center gap-3 rounded-3xl bg-white px-6 py-10 text-slate-900 shadow-2xl transition hover:scale-[1.02]">
              <span className="text-7xl" aria-hidden>📇</span>
              <span className="text-3xl font-black">Con gafete</span>
              <span className="text-base text-slate-500">Enseña el QR</span>
            </button>
            <button type="button" onClick={() => { setRes(null); setAviso(null); setModo("rostro"); }} className="flex flex-col items-center gap-3 rounded-3xl bg-white/95 px-6 py-10 text-slate-900 shadow-2xl transition hover:scale-[1.02]">
              <span className="text-7xl" aria-hidden>🙂</span>
              <span className="text-3xl font-black">Con rostro</span>
              <span className="text-base text-slate-500">Si olvidaste tu gafete</span>
            </button>
          </div>
        )}
      </section>

      <footer className="bg-black/20 px-5 py-3">
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-blue-200">Hoy · prueba</p>
        {hoy.length === 0 ? <p className="text-sm text-blue-100">Nadie ha checado todavía.</p> : (
          <ul className="flex gap-4 overflow-x-auto pb-1 text-sm">
            {hoy.map((h, i) => (
              <li key={i} className="shrink-0"><b>{h.nombre.split(" ")[0]}</b> <span className="text-blue-100">{h.tipo === "entrada" ? "entró" : "salió"} {hora(h.at)} {h.metodo === "rostro" ? "🙂" : "📇"}</span></li>
            ))}
          </ul>
        )}
      </footer>
    </main>
  );
}
