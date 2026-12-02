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
