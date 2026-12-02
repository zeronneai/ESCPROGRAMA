"use server";

import { requireUser } from "@/lib/auth/guards";

export type Ubicacion = { lat: number; lng: number; exacta: boolean; fuente: string } | null;

// Caja de la ciudad de Chihuahua (para no caer en otra ciudad con una calle del mismo nombre).
const CAJA = { oeste: -106.28, norte: 28.82, este: -105.88, sur: 28.5 };
const dentro = (lat: number, lng: number) => lat <= CAJA.norte && lat >= CAJA.sur && lng >= CAJA.oeste && lng <= CAJA.este;

async function nominatim(params: Record<string, string>): Promise<{ lat: number; lng: number } | null> {
  const q = new URLSearchParams({ format: "jsonv2", limit: "1", countrycodes: "mx", viewbox: `${CAJA.oeste},${CAJA.norte},${CAJA.este},${CAJA.sur}`, bounded: "1", ...params });
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?${q}`, { headers: { "User-Agent": "ESC-Portal-Demo/1.0 (fburgos@elsauz.com)", "Accept-Language": "es" }, signal: AbortSignal.timeout(6000), cache: "no-store" });
    if (!r.ok) return null;
    const d = (await r.json()) as { lat: string; lon: string }[];
    if (!d.length) return null;
    const lat = Number(d[0].lat), lng = Number(d[0].lon);
    return dentro(lat, lng) ? { lat, lng } : null;
  } catch {
    return null;
  }
}

async function google(direccion: string, key: string): Promise<Ubicacion> {
  try {
    const q = new URLSearchParams({ address: `${direccion}, Chihuahua, Chih., Mexico`, key, region: "mx", language: "es", bounds: `${CAJA.sur},${CAJA.oeste}|${CAJA.norte},${CAJA.este}` });
    const r = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?${q}`, { signal: AbortSignal.timeout(6000), cache: "no-store" });
    const d = (await r.json()) as { results?: { geometry: { location: { lat: number; lng: number }; location_type: string } }[] };
    const g = d.results?.[0]?.geometry;
    if (!g || !dentro(g.location.lat, g.location.lng)) return null;
    return { lat: g.location.lat, lng: g.location.lng, exacta: g.location_type === "ROOFTOP" || g.location_type === "RANGE_INTERPOLATED", fuente: "Google Maps" };
  } catch {
    return null;
  }
}

/**
 * Demo de Entrega de material (solo comprador): ubica una direccion de factura en Chihuahua.
 * Con GOOGLE_MAPS_API_KEY usa Google; si no, el mapa libre (OpenStreetMap), que es menos preciso:
 * prueba la direccion completa, luego calle y numero, y al final la colonia o el codigo postal.
 */
export async function ubicarDireccionAction(direccion: string): Promise<Ubicacion> {
  const u = await requireUser();
  if (u.rol !== "comprador") return null;
  const d = (direccion ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (d.length < 5) return null;
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (key) {
    const g = await google(d, key);
    if (g) return g;
  }
  const limpio = d.replace(/\b(MEXICO|MÉXICO|CHIH\.?|CHIHUAHUA)\b/gi, " ").replace(/\s+/g, " ").trim();
  const cp = /\b(3[01]\d{3})\b/.exec(d)?.[1] ?? null;
  const sinCp = limpio.replace(/\b(C\.?\s?P\.?)\s*:?\s*\d{5}\b|\b\d{5}\b/gi, " ").replace(/\s+/g, " ").trim();
  // Calle y numero: lo que va antes de "COL." / "FRACC." / la primera coma con colonia.
  const calle = sinCp.split(/\b(?:COL(?:ONIA)?\.?|FRACC(?:IONAMIENTO)?\.?|ZONA|PARQUE|COMPLEJO)\b/i)[0].replace(/[,;]\s*$/, "").replace(/\b(NO\.?|NUM\.?|#)\s*/gi, "").trim();
  const colonia = /\b(?:COL(?:ONIA)?\.?|FRACC(?:IONAMIENTO)?\.?)\s+([^,;]+)/i.exec(sinCp)?.[1]?.trim() ?? null;
  const m = /^(.*?)[\s,]+(\d+[A-Z\-]*)\b/i.exec(calle);
  const intentos: [Record<string, string>, boolean][] = [];
  if (m) intentos.push([{ street: `${m[2].replace(/[^\d]/g, "")} ${m[1]}`, city: "Chihuahua", state: "Chihuahua" }, true]);
  intentos.push([{ q: `${calle}, Chihuahua, Chihuahua` }, true]);
  if (m) intentos.push([{ q: `${m[1]}${colonia ? `, ${colonia}` : ""}, Chihuahua, Chihuahua` }, false]);
  if (colonia) intentos.push([{ q: `${colonia}, Chihuahua, Chihuahua` }, false]);
  if (cp) intentos.push([{ postalcode: cp, city: "Chihuahua", state: "Chihuahua" }, false]);
  for (const [p, exacta] of intentos) {
    const r = await nominatim(p);
    if (r) return { ...r, exacta, fuente: "OpenStreetMap" };
  }
  return null;
}

export type RutaCalle = {
  /** Orden de las paradas (indices de las que se mandaron). */
  orden: number[];
  /** Tramo para llegar a cada parada, en ese orden; el ultimo es el regreso a la base. */
  tramos: { min: number; km: number }[];
  /** Linea de la ruta por las calles. */
  linea: { lat: number; lng: number }[];
} | null;

function decodificar(enc: string): { lat: number; lng: number }[] {
  const out: { lat: number; lng: number }[] = [];
  let i = 0, lat = 0, lng = 0;
  while (i < enc.length) {
    for (const eje of [0, 1]) {
      let r = 0, s = 0, b: number;
      do {
        b = enc.charCodeAt(i++) - 63;
        r |= (b & 0x1f) << s;
        s += 5;
      } while (b >= 0x20 && i < enc.length);
      const d = r & 1 ? ~(r >> 1) : r >> 1;
      if (eje === 0) lat += d;
      else lng += d;
    }
    out.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return out;
}

/**
 * Demo de Entrega de material (solo comprador): ruta de un camion por las calles con Google Maps (Routes API).
 * Sale de la base, pasa por las paradas y regresa. Con `optimizar` Google elige el mejor orden; si no,
 * respeta el orden que se le manda (cuando hay clientes con horario). Regresa null si no hay clave o falla:
 * el demo sigue con los tiempos estimados. Una llamada por camion (no por pareja de puntos).
 */
export async function rutaCalleAction(base: { lat: number; lng: number }, paradas: { lat: number; lng: number }[], optimizar: boolean, salida: string): Promise<RutaCalle> {
  const u = await requireUser();
  if (u.rol !== "comprador") return null;
  const key = process.env.GOOGLE_MAPS_API_KEY;
  const ok = (p: { lat: number; lng: number }) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;
  if (!key || !ok(base) || !paradas.length || paradas.length > 25 || !paradas.every(ok)) return null;
  const punto = (p: { lat: number; lng: number }) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });
  // Hora de salida de hoy en Chihuahua (UTC-6). Google solo acepta horas futuras: si ya paso, usa el trafico de ahorita.
  const hoy = new Date(Date.now() - 6 * 3600_000).toISOString().slice(0, 10);
  const sale = /^\d{2}:\d{2}$/.test(salida) ? new Date(`${hoy}T${salida}:00-06:00`) : null;
  const body: Record<string, unknown> = {
    origin: punto(base), destination: punto(base), intermediates: paradas.map(punto),
    travelMode: "DRIVE", routingPreference: "TRAFFIC_AWARE", languageCode: "es-MX", units: "METRIC",
    ...(optimizar && paradas.length > 1 ? { optimizeWaypointOrder: true } : {}),
    ...(sale && sale.getTime() > Date.now() + 60_000 ? { departureTime: sale.toISOString() } : {}),
  };
  try {
    const r = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST", cache: "no-store", signal: AbortSignal.timeout(9000),
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "routes.legs.duration,routes.legs.distanceMeters,routes.polyline.encodedPolyline,routes.optimizedIntermediateWaypointIndex" },
      body: JSON.stringify(body),
    });
    if (!r.ok) {
      console.error("rutaCalle", r.status, (await r.text()).slice(0, 300));
      return null;
    }
    const d = (await r.json()) as { routes?: { legs?: { duration?: string; distanceMeters?: number }[]; polyline?: { encodedPolyline?: string }; optimizedIntermediateWaypointIndex?: number[] }[] };
    const ruta = d.routes?.[0];
    if (!ruta?.legs || ruta.legs.length !== paradas.length + 1) return null;
    const idx = ruta.optimizedIntermediateWaypointIndex;
    const orden = optimizar && idx && idx.length === paradas.length && idx.every((i) => i >= 0 && i < paradas.length) ? idx : paradas.map((_, i) => i);
    let linea = ruta.polyline?.encodedPolyline ? decodificar(ruta.polyline.encodedPolyline) : [];
    if (linea.length > 900) {
      const paso = Math.ceil(linea.length / 900);
      linea = linea.filter((_, i) => i % paso === 0 || i === linea.length - 1);
    }
    return { orden, tramos: ruta.legs.map((l) => ({ min: Number(String(l.duration ?? "0s").replace("s", "")) / 60, km: (l.distanceMeters ?? 0) / 1000 })), linea };
  } catch (e) {
    console.error("rutaCalle", e);
    return null;
  }
}
