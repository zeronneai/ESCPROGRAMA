"use client";

/**
 * Reconocimiento de rostro en el navegador (demo del checador). Nada sale del telefono: los modelos se cargan
 * del propio portal (/modelos-rostro) y la "huella" del rostro es un vector de 128 numeros.
 *  - "completo": detector preciso (SSD) + 68 puntos + huella. Para registrar y para saber quien es.
 *  - "rapido": detector ligero + 68 puntos, sin huella. Para la prueba de vida (parpadeo o giro), que
 *    necesita muchas fotos por segundo para no perderse un parpadeo.
 */
type FaceApi = typeof import("@vladmandic/face-api");
let cargando: Promise<FaceApi> | null = null;

export function cargarRostro(): Promise<FaceApi> {
  if (!cargando) {
    cargando = (async () => {
      const f = await import("@vladmandic/face-api");
      await (f.tf as unknown as { ready: () => Promise<void> }).ready();
      await Promise.all([
        f.nets.ssdMobilenetv1.loadFromUri("/modelos-rostro"),
        f.nets.tinyFaceDetector.loadFromUri("/modelos-rostro"),
        f.nets.faceLandmark68Net.loadFromUri("/modelos-rostro"),
        f.nets.faceRecognitionNet.loadFromUri("/modelos-rostro"),
      ]);
      return f;
    })();
    cargando.catch(() => {
      cargando = null;
    });
  }
  return cargando;
}

type P = { x: number; y: number };
export interface Deteccion {
  descriptor: Float32Array | null;
  score: number;
  /** Caja del rostro en pixeles del video. */
  caja: { x: number; y: number; w: number; h: number };
  /** Los 68 puntos del rostro (pixeles del video). */
  puntos: P[];
  /** Apertura de los ojos (EAR): abierto ~0.3, cerrado < 0.2. */
  ojos: number;
  /** Giro de la cabeza: 0 de frente, negativo/positivo a cada lado. */
  giro: number;
}

const d = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y);
const ear = (o: P[]) => (d(o[1], o[5]) + d(o[2], o[4])) / (2 * d(o[0], o[3]) || 1);

export async function detectar(f: FaceApi, video: HTMLVideoElement, modo: "completo" | "rapido" = "completo"): Promise<Deteccion | null> {
  if (!video.videoWidth) return null;
  const opciones = modo === "completo" ? new f.SsdMobilenetv1Options({ minConfidence: 0.4, maxResults: 1 }) : new f.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.35 });
  const base = f.detectSingleFace(video, opciones).withFaceLandmarks();
  const r = modo === "completo" ? await base.withFaceDescriptor() : await base;
  if (!r) return null;
  const pts = r.landmarks.positions.map((p) => ({ x: p.x, y: p.y }));
  const ojos = (ear(pts.slice(36, 42)) + ear(pts.slice(42, 48))) / 2;
  const centroOjos = (pts[36].x + pts[45].x) / 2;
  const giro = (pts[30].x - centroOjos) / (d(pts[36], pts[45]) || 1);
  const b = r.detection.box;
  return {
    descriptor: "descriptor" in r ? (r as { descriptor: Float32Array }).descriptor : null,
    score: r.detection.score,
    caja: { x: b.x, y: b.y, w: b.width, h: b.height },
    puntos: pts,
    ojos,
    giro,
  };
}

/** Distancia entre dos huellas: menos de ~0.55 es la misma persona. */
export function distancia(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2;
  return Math.sqrt(s);
}
export const UMBRAL = 0.55;
/** De distancia a "% de parecido" para mostrarlo (solo informativo). */
export const parecido = (dist: number) => Math.max(0, Math.min(100, Math.round((1 - dist / 1.2) * 100)));

/**
 * Compara una huella con las registradas. Usa el promedio de las 2 muestras mas parecidas de cada persona
 * (mas estable que una sola) y pide que el segundo lugar quede claramente atras.
 */
export function identificar<T extends { id: string; descriptores: number[][] }>(huella: ArrayLike<number>, personas: T[]): { persona: T; dist: number; seguro: boolean } | null {
  const res = personas
    .map((p) => {
      const ds = p.descriptores.map((x) => distancia(x, huella)).sort((a, b) => a - b);
      const dist = ds.length > 1 ? (ds[0] + ds[1]) / 2 : ds[0] ?? 9;
      return { persona: p, dist, min: ds[0] ?? 9 };
    })
    .sort((a, b) => a.dist - b.dist);
  const [uno, dos] = res;
  if (!uno) return null;
  const seguro = uno.min < UMBRAL && uno.dist < UMBRAL + 0.05 && (!dos || dos.dist - uno.dist > 0.06);
  return { persona: uno.persona, dist: uno.dist, seguro };
}

/**
 * Dibuja la caja y los 68 puntos sobre el video (que se muestra con object-cover y, con la camara frontal, como espejo).
 */
export function dibujar(canvas: HTMLCanvasElement | null, video: HTMLVideoElement | null, det: Deteccion | null, color: string, espejo: boolean) {
  if (!canvas || !video) return;
  const W = video.clientWidth, H = video.clientHeight;
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  const g = canvas.getContext("2d")!;
  g.clearRect(0, 0, W, H);
  if (!det || !video.videoWidth) return;
  const k = Math.max(W / video.videoWidth, H / video.videoHeight);
  const ox = (W - video.videoWidth * k) / 2, oy = (H - video.videoHeight * k) / 2;
  const X = (x: number) => (espejo ? W - (x * k + ox) : x * k + ox);
  const Y = (y: number) => y * k + oy;
  g.strokeStyle = color;
  g.lineWidth = 3;
  const x1 = X(det.caja.x), x2 = X(det.caja.x + det.caja.w);
  g.strokeRect(Math.min(x1, x2), Y(det.caja.y), Math.abs(x2 - x1), det.caja.h * k);
  g.fillStyle = color;
  for (const p of det.puntos) {
    g.beginPath();
    g.arc(X(p.x), Y(p.y), 2.2, 0, Math.PI * 2);
    g.fill();
  }
  // Contorno de ojos, cejas, nariz y boca para que se vea el "mapa" del rostro.
  g.lineWidth = 1.5;
  g.globalAlpha = 0.7;
  for (const [a, b, cerrar] of [[0, 16, false], [17, 21, false], [22, 26, false], [27, 35, false], [36, 41, true], [42, 47, true], [48, 59, true]] as [number, number, boolean][]) {
    g.beginPath();
    for (let i = a; i <= b; i++) (i === a ? g.moveTo : g.lineTo).call(g, X(det.puntos[i].x), Y(det.puntos[i].y));
    if (cerrar) g.closePath();
    g.stroke();
  }
  g.globalAlpha = 1;
}

/** Foto chica del video (recortada al rostro si se pasa la caja), con texto abajo. */
export function foto(video: HTMLVideoElement, caja: Deteccion["caja"] | null, espejo: boolean, texto?: string, lado = 320): string {
  const c = document.createElement("canvas");
  let sx = 0, sy = 0, sw = video.videoWidth, sh = video.videoHeight;
  if (caja) {
    const m = Math.max(caja.w, caja.h) * 1.7;
    sx = Math.max(0, caja.x + caja.w / 2 - m / 2);
    sy = Math.max(0, caja.y + caja.h / 2 - m / 2);
    sw = Math.min(m, video.videoWidth - sx);
    sh = Math.min(m, video.videoHeight - sy);
  }
  const k = lado / Math.max(sw, sh);
  c.width = Math.round(sw * k);
  c.height = Math.round(sh * k);
  const g = c.getContext("2d")!;
  if (espejo) {
    g.translate(c.width, 0);
    g.scale(-1, 1);
  }
  g.drawImage(video, sx, sy, sw, sh, 0, 0, c.width, c.height);
  g.setTransform(1, 0, 0, 1, 0, 0);
  if (texto) {
    const t = Math.max(11, Math.round(c.width / 22));
    g.fillStyle = "rgba(0,0,0,0.6)";
    g.fillRect(0, c.height - t * 1.9, c.width, t * 1.9);
    g.fillStyle = "#fff";
    g.font = `bold ${t}px system-ui, sans-serif`;
    g.fillText(texto, t * 0.5, c.height - t * 0.6, c.width - t);
  }
  return c.toDataURL("image/jpeg", 0.7);
}
