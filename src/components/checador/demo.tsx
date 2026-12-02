"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/components/feedback-global";
import { Button, Card, Input } from "@/components/ui";
import { cargarRostro, detectar, dibujar, distancia, foto, identificar, parecido, UMBRAL, type Deteccion } from "@/lib/rostro";

export interface UsuarioSistema { id: string; nombre: string; rol: string }
interface Rostro { id: string; nombre: string; rol: string; descriptores: number[][]; foto: string; at: string; consentimiento: boolean }
interface Checada { id: string; usuario: string; nombre: string; tipo: "entrada" | "salida"; at: string; dia: string; hora: string; foto: string; parecido: number; /** Se vio movimiento natural (parpadeo o giro): no es una foto. Si no, queda para revisar. */ parpadeo: boolean }
interface Datos { rostros: Record<string, Rostro>; checadas: Checada[] }

const LLAVE = "esc-demo-checador-v1";
const MUESTRAS = 6;
const hoy = () => new Date().toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" });
const hora = () => new Date().toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" });
const diaClave = () => new Date().toLocaleDateString("en-CA");

function leer(): Datos {
  try {
    const d = JSON.parse(localStorage.getItem(LLAVE) ?? "null") as Datos | null;
    if (d?.rostros && Array.isArray(d.checadas)) return d;
  } catch {}
  return { rostros: {}, checadas: [] };
}
function guardar(d: Datos) {
  try {
    localStorage.setItem(LLAVE, JSON.stringify({ ...d, checadas: d.checadas.slice(0, 120) }));
  } catch {
    toast("El navegador ya no tiene espacio para guardar más fotos del demo. Borra checadas viejas.", "error");
  }
}

/** Camara en vivo. `frente` = camara frontal (selfie, se ve como espejo). */
function useCamara(activa: boolean, frente: boolean) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [lista, setLista] = useState(false);
  useEffect(() => {
    if (!activa) return;
    let stream: MediaStream | null = null;
    let vivo = true;
    setLista(false);
    setError(null);
    navigator.mediaDevices
      // Sin pedir un tamano cuadrado: el iPhone cambia de lente/recorte al arrancar si se le pide uno raro.
      ?.getUserMedia({ video: { facingMode: { ideal: frente ? "user" : "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
      .then(async (s) => {
        if (!vivo) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        const v = video.current;
        if (!v) return;
        v.srcObject = s;
        await v.play().catch(() => undefined);
        // Se muestra hasta que la imagen ya no cambia de tamano y lleva un ratito corriendo (el iPhone ajusta
        // enfoque, exposicion y orientacion en los primeros cuadros y por eso "brincaba").
        let previo = "";
        let iguales = 0;
        const inicio = Date.now();
        while (vivo && Date.now() - inicio < 2500) {
          const actual = `${v.videoWidth}x${v.videoHeight}`;
          iguales = actual === previo && v.videoWidth > 0 ? iguales + 1 : 0;
          previo = actual;
          if (iguales >= 4 && v.currentTime > 0.5) break;
          await new Promise((ok) => setTimeout(ok, 100));
        }
        if (vivo) setLista(true);
      })
      .catch((e: Error) => setError(e?.name === "NotAllowedError" ? "No se dio permiso para usar la cámara. Actívalo en el navegador." : "No se pudo abrir la cámara."));
    if (!navigator.mediaDevices) setError("Este navegador no permite usar la cámara (se necesita https).");
    return () => {
      vivo = false;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [activa, frente]);
  return { video, error, lista };
}

export function ChecadorDemo({ usuarios }: { usuarios: UsuarioSistema[] }) {
  const [datos, setDatos] = useState<Datos>({ rostros: {}, checadas: [] });
  const [vista, setVista] = useState<"registrar" | "checadas">("registrar");
  const [kiosco, setKiosco] = useState(false);
  const [modelos, setModelos] = useState<"cargando" | "listos" | "error">("cargando");
  const [entrada, setEntrada] = useState("08:00");
  const [tolerancia, setTolerancia] = useState(10);

  useEffect(() => {
    setDatos(leer());
    cargarRostro().then(() => setModelos("listos")).catch(() => setModelos("error"));
  }, []);
  const cambiar = useCallback((fn: (d: Datos) => Datos) => setDatos((d) => {
    const n = fn(d);
    guardar(n);
    return n;
  }), []);

  const abrirChecador = () => {
    setKiosco(true);
    document.documentElement.requestFullscreen?.().catch(() => undefined);
  };
  const salirChecador = () => {
    setKiosco(false);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
  };

  const registrados = Object.values(datos.rostros);
  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center justify-between gap-3 border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        <span><b>Demostración.</b> Los rostros y checadas se guardan solo en este navegador (en la versión real van a la base). Registra tu rostro y luego abre el checador en el mismo dispositivo.</span>
        {modelos === "cargando" && <span className="text-xs font-semibold">Cargando reconocimiento facial…</span>}
        {modelos === "error" && <span className="text-xs font-semibold text-red-700">No se pudo cargar el reconocimiento facial. Recarga la página.</span>}
      </Card>

      <div className="grid gap-2 sm:grid-cols-3">
        {([["registrar", "Registrar rostros", `${registrados.length} registrado(s)`], ["checadas", "Checadas", `${datos.checadas.filter((c) => c.dia === diaClave()).length} hoy`]] as const).map(([v, t, d]) => (
          <button key={v} type="button" onClick={() => setVista(v)} className={`rounded-xl border-2 px-4 py-3 text-left ${vista === v ? "border-brand-600 bg-brand-600 text-white" : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"}`}>
            <span className="block text-sm font-bold">{t}</span>
            <span className={`block text-xs ${vista === v ? "text-white/80" : "text-slate-500"}`}>{d}</span>
          </button>
        ))}
        <button type="button" disabled={modelos !== "listos" || !registrados.length} onClick={abrirChecador} className="rounded-xl bg-slate-900 px-4 py-3 text-left text-white shadow-md hover:bg-slate-800 disabled:opacity-50">
          <span className="block text-sm font-bold">⏱ Abrir checador (modo entrada)</span>
          <span className="block text-xs text-white/75">{registrados.length ? "Pantalla completa para el celular de la entrada" : "Primero registra al menos un rostro"}</span>
        </button>
      </div>

      {vista === "registrar" && <Registrar usuarios={usuarios} datos={datos} cambiar={cambiar} listos={modelos === "listos"} />}
      {vista === "checadas" && <Checadas datos={datos} cambiar={cambiar} entrada={entrada} setEntrada={setEntrada} tolerancia={tolerancia} setTolerancia={setTolerancia} />}

      {kiosco && <Kiosco datos={datos} cambiar={cambiar} salir={salirChecador} />}
    </div>
  );
}

/** Alta del rostro: se elige el usuario del sistema y se toman 5 muestras automaticas. */
function Registrar({ usuarios, datos, cambiar, listos }: { usuarios: UsuarioSistema[]; datos: Datos; cambiar: (fn: (d: Datos) => Datos) => void; listos: boolean }) {
  const [buscar, setBuscar] = useState("");
  const [elegido, setElegido] = useState<UsuarioSistema | null>(null);
  const [acepto, setAcepto] = useState(false);
  const [frente, setFrente] = useState(true);
  const [tomando, setTomando] = useState(false);
  const [muestras, setMuestras] = useState<number[][]>([]);
  const [aviso, setAviso] = useState("");
  const [calidad, setCalidad] = useState<number | null>(null);
  const lienzo = useRef<HTMLCanvasElement>(null);
  const { video, error, lista } = useCamara(tomando, frente);
  const ultima = useRef<number[] | null>(null);

  const filtrados = useMemo(() => {
    const q = buscar.trim().toLowerCase();
    return usuarios.filter((u) => !q || u.nombre.toLowerCase().includes(q)).slice(0, 40);
  }, [usuarios, buscar]);

  useEffect(() => {
    if (!tomando || !lista || !elegido) return;
    let vivo = true;
    let tomadas: number[][] = [];
    let fotoFinal = "";
    const ciclo = async () => {
      const f = await cargarRostro();
      const pasos = ["Mira de frente", "Voltea tantito a tu izquierda", "Voltea tantito a tu derecha", "Sube un poco la barbilla", "Baja un poco la barbilla", "De frente otra vez"];
      while (vivo && tomadas.length < MUESTRAS) {
        const r = video.current ? await detectar(f, video.current, "completo").catch(() => null) : null;
        if (!vivo) return;
        const ancho = video.current?.videoWidth ?? 640;
        dibujar(lienzo.current, video.current, r, r && r.score >= 0.6 && r.caja.w >= ancho * 0.15 ? "#4ade80" : "#fbbf24", frente);
        if (!r) setAviso("No veo tu cara. Acércate y mira a la cámara, con luz de frente.");
        else if (r.caja.w < ancho * 0.15) setAviso("Acércate un poco más.");
        else if (r.score < 0.6) setAviso("Ponte de frente, con buena luz (sin contraluz).");
        else if (r.descriptor) {
          setCalidad(Math.round(r.score * 100));
          const v = Array.from(r.descriptor);
          // Muestras un poco distintas entre si (distintos angulos) para que reconozca mejor.
          if (!ultima.current || distancia(ultima.current, v) > 0.05 || tomadas.length === 0) {
            tomadas = [...tomadas, v];
            ultima.current = v;
            setMuestras(tomadas);
            if (tomadas.length === 1) fotoFinal = foto(video.current!, r.caja, frente);
          }
          setAviso(tomadas.length < MUESTRAS ? `${pasos[tomadas.length]} (${tomadas.length}/${MUESTRAS})` : "Listo");
        }
        await new Promise((ok) => setTimeout(ok, 250));
      }
      if (!vivo) return;
      // Si ya estaba registrada otra persona con esta cara, se avisa (no se registra dos veces).
      const otro = Object.values(datos.rostros).find((x) => x.id !== elegido.id && x.descriptores.some((dd) => tomadas.some((t) => distancia(dd, t) < UMBRAL * 0.85)));
      if (otro) {
        toast(`Este rostro se parece mucho al de ${otro.nombre}. Revisa que sea la persona correcta.`, "error");
        setTomando(false);
        setMuestras([]);
        return;
      }
      cambiar((d) => ({ ...d, rostros: { ...d.rostros, [elegido.id]: { id: elegido.id, nombre: elegido.nombre, rol: elegido.rol, descriptores: tomadas, foto: fotoFinal || foto(video.current!, null, frente), at: `${hoy()} ${hora()}`, consentimiento: true } } }));
      toast(`Rostro de ${elegido.nombre} registrado. Ya puede checar.`, "success");
      setTomando(false);
      setMuestras([]);
      setElegido(null);
      setAcepto(false);
      ultima.current = null;
    };
    ciclo();
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tomando, lista, elegido?.id, frente]);

  const empezar = () => {
    if (!elegido || !acepto) return;
    setMuestras([]);
    ultima.current = null;
    setAviso("Mira a la cámara");
    setTomando(true);
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
      <Card className="space-y-3 p-4">
        <h2 className="text-base font-semibold text-slate-900">1. ¿Quién se registra?</h2>
        {!elegido ? (
          <>
            <Input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Busca por nombre (usuarios del portal)" />
            <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
              {filtrados.map((u) => (
                <button key={u.id} type="button" onClick={() => setElegido(u)} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50">
                  <span><b>{u.nombre}</b> <span className="text-xs text-slate-500">· {u.rol}</span></span>
                  {datos.rostros[u.id] ? <span className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-800">Ya registrado</span> : <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">Sin rostro</span>}
                </button>
              ))}
              {filtrados.length === 0 && <p className="px-3 py-2 text-sm text-slate-500">No hay usuarios con ese nombre.</p>}
            </div>
          </>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-lg border border-brand-200 bg-brand-50 px-3 py-2">
              <span className="text-sm"><b>{elegido.nombre}</b> <span className="text-xs text-slate-500">· {elegido.rol}</span>{datos.rostros[elegido.id] && <span className="ml-2 text-xs text-amber-700">(se reemplaza su rostro)</span>}</span>
              {!tomando && <button type="button" onClick={() => { setElegido(null); setAcepto(false); }} className="text-xs text-slate-500 underline">Cambiar</button>}
            </div>
            <label className="flex items-start gap-2 rounded-lg border border-slate-200 p-3 text-xs text-slate-700">
              <input type="checkbox" checked={acepto} disabled={tomando} onChange={(e) => setAcepto(e.target.checked)} className="mt-0.5 h-4 w-4" />
              <span><b>{elegido.nombre} aceptó el aviso de privacidad</b> y da su consentimiento para usar su rostro solo para registrar su asistencia. <span className="text-slate-500">(En la versión real lo firma en pantalla.)</span></span>
            </label>
            {!tomando && <Button type="button" onClick={empezar} disabled={!acepto || !listos}>{listos ? "2. Abrir cámara y registrar rostro" : "Cargando reconocimiento…"}</Button>}
          </div>
        )}

        {registrados(datos).length > 0 && (
          <div className="space-y-2 border-t border-slate-100 pt-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Rostros registrados ({registrados(datos).length})</p>
            {registrados(datos).map((r) => (
              <div key={r.id} className="flex items-center gap-3 text-sm">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={r.foto} alt="" className="h-10 w-10 rounded-full object-cover" />
                <span className="min-w-0 flex-1"><b>{r.nombre}</b><span className="block text-xs text-slate-500">{r.rol} · {r.at}</span></span>
                <button type="button" onClick={() => cambiar((d) => { const x = { ...d.rostros }; delete x[r.id]; return { ...d, rostros: x }; })} className="text-xs text-red-600 underline">Borrar</button>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-900">Cámara</h2>
          <button type="button" onClick={() => setFrente((x) => !x)} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700">🔄 Usar cámara {frente ? "trasera" : "frontal"}</button>
        </div>
        <div className="relative aspect-square overflow-hidden rounded-2xl bg-slate-900">
          {tomando ? (
            <>
              <video ref={video} playsInline muted autoPlay className={`h-full w-full object-cover transition-opacity duration-300 ${frente ? "-scale-x-100" : ""} ${lista ? "opacity-100" : "opacity-0"}`} />
              {!lista && !error && <span className="absolute inset-0 flex items-center justify-center text-sm font-semibold text-white/80">Abriendo cámara…</span>}
              <canvas ref={lienzo} className="pointer-events-none absolute inset-0 h-full w-full" />
              {calidad != null && <span className="absolute left-3 top-3 rounded-full bg-black/60 px-2.5 py-1 text-xs font-semibold text-white">Rostro detectado · calidad {calidad}%</span>}
              <div className="absolute inset-x-0 bottom-0 space-y-2 bg-gradient-to-t from-black/80 to-transparent p-4 text-center text-white">
                <p className="text-sm font-semibold">{error ?? aviso}</p>
                <div className="mx-auto flex max-w-[200px] gap-1">{Array.from({ length: MUESTRAS }).map((_, i) => <span key={i} className={`h-2 flex-1 rounded-full ${i < muestras.length ? "bg-green-400" : "bg-white/30"}`} />)}</div>
              </div>
            </>
          ) : (
            <div className="flex h-full items-center justify-center p-6 text-center text-sm text-white/70">Elige a la persona, palomea el consentimiento y abre la cámara. Se toman {MUESTRAS} muestras solas.</div>
          )}
        </div>
        {tomando && <Button type="button" variant="secondary" onClick={() => { setTomando(false); setMuestras([]); }}>Cancelar</Button>}
      </Card>
    </div>
  );
}
const registrados = (d: Datos) => Object.values(d.rostros).sort((a, b) => a.nombre.localeCompare(b.nombre));

/**
 * Checador de la entrada (celular fijo): solo un boton. Abre la camara frontal, reconoce quien es,
 * pide parpadear (para que no se cheque con una foto), registra entrada o salida con dia y hora y regresa al boton.
 */
function Kiosco({ datos, cambiar, salir }: { datos: Datos; cambiar: (fn: (d: Datos) => Datos) => void; salir: () => void }) {
  const [fase, setFase] = useState<"listo" | "camara" | "ok" | "no">("listo");
  const [msg, setMsg] = useState("");
  const [res, setRes] = useState<Checada | null>(null);
  const [reloj, setReloj] = useState({ h: hora(), d: hoy() });
  const { video, error, lista } = useCamara(fase === "camara", true);
  const toques = useRef<number[]>([]);
  const lienzo = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const t = setInterval(() => setReloj({ h: new Date().toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", second: "2-digit" }), d: hoy() }), 1000);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && salir();
    window.addEventListener("keydown", esc);
    return () => {
      clearInterval(t);
      window.removeEventListener("keydown", esc);
    };
  }, [salir]);

  // Despues del resultado regresa solo al boton.
  useEffect(() => {
    if (fase !== "ok" && fase !== "no") return;
    const t = setTimeout(() => setFase("listo"), fase === "ok" ? 4500 : 3500);
    return () => clearTimeout(t);
  }, [fase]);

  useEffect(() => {
    if (fase !== "camara" || !lista) return;
    let vivo = true;
    const ciclo = async () => {
      const f = await cargarRostro();
      const personas = Object.values(datos.rostros);
      const espera = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
      // Quien es (detector preciso, 2 lecturas seguras de la misma persona) y, al mismo tiempo, prueba de vida
      // sin pedir nada: una persona real siempre se mueve tantito (ojos, cabeza); una foto no. Si no se ve
      // movimiento, la checada SI se registra pero queda marcada para revisar su foto.
      const fin = Date.now() + 10000;
      let quien: { r: Rostro; dist: number } | null = null;
      let mejorVisto: number | null = null;
      let vioCara = false;
      let caja: Deteccion["caja"] | null = null;
      const votos: Record<string, number> = {};
      const giros: number[] = [];
      const ojos: number[] = [];
      const anota = (r: Deteccion) => {
        giros.push(r.giro);
        ojos.push(r.ojos);
      };
      const seMovio = () => {
        if (giros.length < 3) return false;
        const g = Math.max(...giros) - Math.min(...giros);
        const o = Math.max(...ojos);
        return g > 0.05 || (o > 0.2 && Math.min(...ojos) < o * 0.8);
      };
      setMsg("Mira a la cámara");
      while (vivo && Date.now() < fin && !quien) {
        const r = video.current ? await detectar(f, video.current, "completo").catch(() => null) : null;
        if (!vivo) return;
        if (!r?.descriptor) {
          dibujar(lienzo.current, video.current, null, "#fff", true);
          setMsg(vioCara ? "Mira a la cámara" : "Acércate y mira a la cámara");
          await espera(60);
          continue;
        }
        vioCara = true;
        anota(r);
        const id = identificar(r.descriptor, personas);
        if (id) mejorVisto = mejorVisto == null ? id.dist : Math.min(mejorVisto, id.dist);
        dibujar(lienzo.current, video.current, r, id?.seguro ? "#4ade80" : "#fbbf24", true);
        if (id?.seguro) {
          votos[id.persona.id] = (votos[id.persona.id] ?? 0) + 1;
          setMsg("Reconociendo…");
          if (votos[id.persona.id] >= 2) {
            quien = { r: id.persona, dist: id.dist };
            caja = r.caja;
          }
        } else setMsg("Reconociendo…");
        await espera(60);
      }
      if (!vivo) return;
      if (!quien) {
        setMsg(!vioCara ? "No vi tu cara. Acércate, con luz de frente, e intenta otra vez." : `No te reconocí${mejorVisto != null ? ` (parecido ${parecido(mejorVisto)}%)` : ""}. Intenta otra vez o avisa a tu supervisor.`);
        setFase("no");
        return;
      }
      // Si en la identificacion no se alcanzo a ver movimiento, se mira 1.5 segundos mas con el detector rapido (sin pedir nada).
      const finVida = Date.now() + 1500;
      setMsg(`Hola ${quien.r.nombre.split(" ")[0]}`);
      while (vivo && !seMovio() && Date.now() < finVida) {
        const r = video.current ? await detectar(f, video.current, "rapido").catch(() => null) : null;
        if (!vivo) return;
        if (r) {
          anota(r);
          dibujar(lienzo.current, video.current, r, "#4ade80", true);
        }
        await espera(10);
      }
      if (!vivo) return;
      const parpadeo = seMovio();
      const yaHoy = datos.checadas.filter((c) => c.usuario === quien!.r.id && c.dia === diaClave());
      const tipo: Checada["tipo"] = yaHoy.length && yaHoy[0].tipo === "entrada" ? "salida" : "entrada";
      const h = hora();
      const c: Checada = {
        id: `${Date.now()}`, usuario: quien.r.id, nombre: quien.r.nombre, tipo, at: new Date().toISOString(), dia: diaClave(), hora: h,
        foto: foto(video.current!, caja, true, `${tipo.toUpperCase()} · ${new Date().toLocaleDateString("es-MX")} ${h}`, 260),
        parecido: parecido(quien.dist), parpadeo,
      };
      cambiar((d) => ({ ...d, checadas: [c, ...d.checadas] }));
      setRes(c);
      setFase("ok");
    };
    ciclo();
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fase, lista]);

  // Salir del modo entrada: 3 toques rapidos al reloj o tecla Esc (para que el empleado no lo cierre por error).
  const tocarReloj = () => {
    const ahora = Date.now();
    toques.current = [...toques.current.filter((t) => ahora - t < 1200), ahora];
    if (toques.current.length >= 3) salir();
  };

  return (
    <div className="fixed inset-0 z-[200] flex flex-col items-center justify-between bg-gradient-to-b from-brand-900 to-slate-950 px-6 pb-[calc(env(safe-area-inset-bottom)+2rem)] pt-[calc(env(safe-area-inset-top)+2rem)] text-white">
      <button type="button" onClick={tocarReloj} className="cursor-default select-none text-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo-esc.png" alt="ESC" className="mx-auto h-9 brightness-0 invert" />
        <p className="mt-4 text-5xl font-black tabular-nums tracking-tight sm:text-6xl">{reloj.h}</p>
        <p className="mt-1 text-base capitalize text-white/70">{reloj.d}</p>
      </button>

      {fase === "listo" && (
        <button type="button" onClick={() => setFase("camara")} className="flex aspect-square w-[min(70vw,320px)] flex-col items-center justify-center rounded-full bg-white text-brand-800 shadow-[0_0_0_12px_rgba(255,255,255,0.12),0_20px_60px_rgba(0,0,0,0.4)] active:scale-95">
          <span className="text-6xl" aria-hidden>☝️</span>
          <span className="mt-2 text-3xl font-black">Checar</span>
        </button>
      )}

      {fase === "camara" && (
        <div className="relative aspect-square w-[min(85vw,420px)] overflow-hidden rounded-full border-4 border-white/80 bg-black shadow-2xl">
          <video ref={video} playsInline muted autoPlay className={`h-full w-full -scale-x-100 object-cover transition-opacity duration-300 ${lista ? "opacity-100" : "opacity-0"}`} />
          {!lista && !error && <span className="absolute inset-0 flex items-center justify-center text-base font-semibold text-white/80">Abriendo cámara…</span>}
          <canvas ref={lienzo} className="pointer-events-none absolute inset-0 h-full w-full" />
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-4 pb-8 pt-10 text-center text-lg font-bold">{error ?? msg}</div>
        </div>
      )}

      {fase === "ok" && res && (
        <div className="flex w-full max-w-sm flex-col items-center gap-4 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={res.foto} alt="" className="h-40 w-40 rounded-full border-4 border-green-400 object-cover" />
          <p className={`rounded-full px-5 py-2 text-xl font-black ${res.tipo === "entrada" ? "bg-green-500" : "bg-sky-500"}`}>✓ {res.tipo === "entrada" ? "Entrada" : "Salida"} {res.hora}</p>
          <p className="text-2xl font-bold">{res.nombre}</p>
          <p className="text-sm text-white/70">{res.tipo === "entrada" ? "¡Buen día!" : "¡Hasta luego!"}</p>
        </div>
      )}

      {fase === "no" && (
        <div className="flex w-full max-w-sm flex-col items-center gap-4 text-center">
          <span className="flex h-32 w-32 items-center justify-center rounded-full bg-red-500/20 text-6xl">✗</span>
          <p className="text-xl font-bold">{msg}</p>
        </div>
      )}

      <p className="text-center text-xs text-white/40">Checador ESC · demo</p>
    </div>
  );
}

function Checadas({ datos, cambiar, entrada, setEntrada, tolerancia, setTolerancia }: { datos: Datos; cambiar: (fn: (d: Datos) => Datos) => void; entrada: string; setEntrada: (v: string) => void; tolerancia: number; setTolerancia: (v: number) => void }) {
  const [ver, setVer] = useState<string | null>(null);
  const [m0] = entrada.split(":").map(Number);
  const limite = (m0 || 8) * 60 + Number(entrada.split(":")[1] || 0) + tolerancia;
  const estado = (c: Checada) => {
    if (c.tipo !== "entrada") return null;
    const [h, m] = c.hora.split(":").map(Number);
    return h * 60 + m > limite ? { t: "Retardo", cls: "bg-red-100 text-red-800" } : { t: "A tiempo", cls: "bg-green-100 text-green-800" };
  };
  const dias = [...new Set(datos.checadas.map((c) => c.dia))];
  return (
    <div className="space-y-3">
      <Card className="flex flex-wrap items-center gap-4 p-3 text-sm">
        <label className="flex items-center gap-2">Hora de entrada <input type="time" value={entrada} onChange={(e) => setEntrada(e.target.value)} className="rounded-md border border-slate-300 px-2 py-1" /></label>
        <label className="flex items-center gap-2">Tolerancia <input type="number" min={0} max={60} value={tolerancia} onChange={(e) => setTolerancia(Number(e.target.value) || 0)} className="w-16 rounded-md border border-slate-300 px-2 py-1" /> min</label>
        {datos.checadas.length > 0 && <button type="button" onClick={() => cambiar((d) => ({ ...d, checadas: [] }))} className="ml-auto text-xs text-red-600 underline">Borrar checadas del demo</button>}
      </Card>
      {datos.checadas.length === 0 && <Card className="p-4 text-sm text-slate-500">Todavía no hay checadas. Abre el checador y checa con tu cara.</Card>}
      {dias.map((dia) => (
        <Card key={dia} className="overflow-hidden">
          <p className="border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{new Date(`${dia}T12:00:00`).toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" })}</p>
          <div className="divide-y divide-slate-100">
            {datos.checadas.filter((c) => c.dia === dia).map((c) => {
              const e = estado(c);
              return (
                <div key={c.id} className="flex items-center gap-3 px-4 py-2.5">
                  <button type="button" onClick={() => setVer(c.foto)}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={c.foto} alt="Foto de la checada" className="h-11 w-11 rounded-full object-cover" />
                  </button>
                  <span className="min-w-0 flex-1 text-sm">
                    <b>{c.nombre}</b>
                    <span className="block text-xs text-slate-500">Parecido {c.parecido}% · {c.parpadeo ? "persona real ✓" : <b className="text-amber-700">⚠ revisar foto (no se vio movimiento)</b>}</span>
                  </span>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${c.tipo === "entrada" ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-700"}`}>{c.tipo === "entrada" ? "Entrada" : "Salida"} {c.hora}</span>
                  {e && <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${e.cls}`}>{e.t}</span>}
                </div>
              );
            })}
          </div>
        </Card>
      ))}
      {ver && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/80 p-4" onClick={() => setVer(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={ver} alt="Foto de la checada" className="max-h-full max-w-full rounded-xl" />
        </div>
      )}
    </div>
  );
}
