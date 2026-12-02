"use client";

/**
 * Reconocimiento de rostro en el navegador (demo del checador). Nada sale del telefono: los modelos se cargan
 * del propio portal (/modelos-rostro) y la "huella" del rostro es un vector de 128 numeros.
 */
type FaceApi = typeof import("@vladmandic/face-api");
let cargando: Promise<FaceApi> | null = null;

export function cargarRostro(): Promise<FaceApi> {
  if (!cargando) {
    cargando = (async () => {
      const f = await import("@vladmandic/face-api");
      await (f.tf as unknown as { ready: () => Promise<void> }).ready();
      await Promise.all([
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

export interface Deteccion {
  descriptor: Float32Array;
  score: number;
  /** Caja del rostro en pixeles del video. */
  caja: { x: number; y: number; w: number; h: number };
  /** Apertura de los ojos (EAR): abierto ~0.3, cerrado < 0.2. */
  ojos: number;
}

type P = { x: number; y: number };
const d = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y);
const ear = (o: P[]) => (d(o[1], o[5]) + d(o[2], o[4])) / (2 * d(o[0], o[3]) || 1);

export async function detectar(f: FaceApi, video: HTMLVideoElement): Promise<Deteccion | null> {
  if (!video.videoWidth) return null;
  const r = await f
    .detectSingleFace(video, new f.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 }))
    .withFaceLandmarks()
    .withFaceDescriptor();
  if (!r) return null;
  const pts = r.landmarks.positions;
  const ojos = (ear(pts.slice(36, 42)) + ear(pts.slice(42, 48))) / 2;
  const b = r.detection.box;
  return { descriptor: r.descriptor, score: r.detection.score, caja: { x: b.x, y: b.y, w: b.width, h: b.height }, ojos };
}

/** Distancia entre dos huellas: menos de ~0.5 es la misma persona. */
export function distancia(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2;
  return Math.sqrt(s);
}
export const UMBRAL = 0.5;
/** De distancia a "% de parecido" para mostrarlo (solo informativo). */
export const parecido = (dist: number) => Math.max(0, Math.min(100, Math.round((1 - dist / 1.2) * 100)));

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
