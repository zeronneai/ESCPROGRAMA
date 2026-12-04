import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { GIROS } from "./mapa";

/**
 * Mapa de clientes: ubica la direccion de la factura con Google Maps y averigua que tipo de empresa es el
 * cliente (giro) buscando en internet. Lo usan el Resumen de ventas (completa los que falten) y el alta de
 * la factura (el cliente nuevo se ubica solo).
 */
export interface Pendiente {
  id: string;
  nombre: string;
  razon_social: string | null;
  rfc: string | null;
  direccion: string | null;
  estado_geo: string | null;
  matriz: string | null;
  falta_geo: boolean;
  falta_giro: boolean;
  giro_vendedor: string | null;
  giro_matriz: string | null;
  giro_detalle_matriz: string | null;
}
interface Geo { lat?: number; lng?: number; ciudad?: string | null; estado?: string | null; pais?: string | null; cp?: string | null; precision?: string; fuente: string; error?: string }

type Comp = { long_name?: string; longText?: string; types: string[] };
const parte = (cs: Comp[], t: string) => {
  const c = cs.find((x) => x.types.includes(t));
  return c ? (c.long_name ?? c.longText ?? null) : null;
};
const EXACTITUD: Record<string, string> = { ROOFTOP: "exacta", RANGE_INTERPOLATED: "calle", GEOMETRIC_CENTER: "zona", APPROXIMATE: "aproximada" };

async function porDireccion(dir: string, key: string): Promise<Geo | null> {
  const conPais = /\b(m[eé]xico|mex\.?|usa|estados unidos|tx|texas)\b/i.test(dir) ? dir : `${dir}, México`;
  const q = new URLSearchParams({ address: conPais, key, region: "mx", language: "es" });
  const r = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?${q}`, { signal: AbortSignal.timeout(8000), cache: "no-store" });
  const d = (await r.json()) as { status: string; error_message?: string; results?: { geometry: { location: { lat: number; lng: number }; location_type: string }; address_components: Comp[] }[] };
  if (d.status === "REQUEST_DENIED") throw new Error(`Google no dejó ubicar: ${d.error_message ?? d.status}`);
  const x = d.results?.[0];
  if (!x) return null;
  const cs = x.address_components;
  return {
    lat: x.geometry.location.lat, lng: x.geometry.location.lng,
    ciudad: parte(cs, "locality") ?? parte(cs, "administrative_area_level_2"),
    estado: parte(cs, "administrative_area_level_1"), pais: parte(cs, "country"), cp: parte(cs, "postal_code"),
    precision: EXACTITUD[x.geometry.location_type] ?? "aproximada", fuente: "google",
  };
}

/** Sin direccion: busca el negocio por nombre (Places API). Si no esta activada, no pasa nada. */
async function porNombre(nombre: string, estado: string | null, key: string): Promise<Geo | null> {
  try {
    const r = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST", cache: "no-store", signal: AbortSignal.timeout(8000),
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "places.location,places.addressComponents" },
      body: JSON.stringify({ textQuery: `${nombre}, ${estado ?? "Chihuahua"}, México`, languageCode: "es", regionCode: "mx", pageSize: 1 }),
    });
    if (!r.ok) return null;
    const d = (await r.json()) as { places?: { location: { latitude: number; longitude: number }; addressComponents?: Comp[] }[] };
    const x = d.places?.[0];
    if (!x) return null;
    const cs = x.addressComponents ?? [];
    return {
      lat: x.location.latitude, lng: x.location.longitude,
      ciudad: parte(cs, "locality"), estado: parte(cs, "administrative_area_level_1"), pais: parte(cs, "country"), cp: parte(cs, "postal_code"),
      precision: "por nombre", fuente: "google-places",
    };
  } catch {
    return null;
  }
}

export async function ubicar(p: Pendiente): Promise<Geo> {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) return { fuente: "google", error: "Falta GOOGLE_MAPS_API_KEY" };
  const dir = (p.direccion ?? "").replace(/\s+/g, " ").trim();
  try {
    const g = (dir.length >= 8 ? await porDireccion(dir, key) : null) ?? (await porNombre(p.matriz ?? p.nombre, p.estado_geo, key));
    return g ?? { fuente: "google", error: dir ? "Google no encontró la dirección" : "La factura no trae dirección" };
  } catch (e) {
    return { fuente: "google", error: (e as Error).message.slice(0, 200) };
  }
}

const SISTEMA = `Clasificas clientes de ESC Representaciones, distribuidora en Chihuahua, México, de guantes, batas, cubrebocas, consumibles de cuarto limpio y equipo de seguridad industrial.
Si no conoces la empresa, búscala en internet (por nombre, razón social o RFC). Responde SOLO con un JSON, sin texto antes ni después:
{"giro": "<uno de la lista>", "detalle": "<qué hace la empresa, en español, máximo 12 palabras>"}
Lista de giros: ${GIROS.join(" | ")}.
Si no encuentras nada confiable usa "Otro / no identificado" y detalle "".`;

/** Tipo de empresa del cliente (con busqueda en internet). null si no hay clave de IA. */
export async function investigarGiro(p: Pendiente): Promise<{ giro: string; detalle: string; fuente: string } | null> {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const cliente = new Anthropic();
  const datos = [
    `Nombre: ${p.matriz ?? p.nombre}`,
    p.razon_social && `Razón social: ${p.razon_social}`,
    p.rfc && `RFC: ${p.rfc}`,
    p.direccion && `Dirección: ${p.direccion}`,
    p.giro_vendedor && `Lo que anotó el vendedor: ${p.giro_vendedor}`,
  ].filter(Boolean).join("\n");
  const pedir = (conBusqueda: boolean) =>
    cliente.messages.create({
      model: process.env.ANTHROPIC_MODEL_RAPIDO || "claude-haiku-5-5",
      max_tokens: 700,
      system: SISTEMA,
      ...(conBusqueda ? { tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 2 }] as unknown as Anthropic.Tool[] } : {}),
      messages: [{ role: "user", content: datos }],
    });
  let r: Anthropic.Message;
  try {
    r = await pedir(true);
  } catch {
    try {
      r = await pedir(false);
    } catch {
      return null;
    }
  }
  const texto = r.content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join("\n");
  const m = texto.match(/\{[^{}]*"giro"[^{}]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]) as { giro?: string; detalle?: string };
    const giro = GIROS.find((g) => g.toLowerCase() === String(j.giro ?? "").toLowerCase()) ?? "Otro / no identificado";
    return { giro, detalle: String(j.detalle ?? "").trim().slice(0, 200), fuente: "ia" };
  } catch {
    return null;
  }
}

/** Ubica e investiga los clientes que lo necesiten (o solo uno). Regresa cuantos se trabajaron. */
export async function completarMapa(supabase: SupabaseClient, limite: number, id: string | null = null): Promise<number> {
  const { data, error } = await supabase.rpc("mapa_pendientes", { p_limit: limite, p_id: id });
  if (error || !data?.length) return 0;
  await Promise.all(
    (data as Pendiente[]).map(async (p) => {
      const [geo, giro] = await Promise.all([
        p.falta_geo ? ubicar(p) : Promise.resolve(null),
        p.falta_giro
          ? p.giro_matriz
            ? Promise.resolve({ giro: p.giro_matriz, detalle: p.giro_detalle_matriz ?? "", fuente: "matriz" })
            : investigarGiro(p)
          : Promise.resolve(null),
      ]);
      // Si no hay clave de IA, se marca igual para no repetirlo en cada visita.
      const giroFinal = p.falta_giro ? giro ?? { giro: "Otro / no identificado", detalle: "", fuente: "sin-ia" } : null;
      await supabase.rpc("mapa_guardar", { p_id: p.id, p: { ...(geo ? { geo } : {}), ...(giroFinal ? { giro: giroFinal } : {}) } });
    }),
  );
  return data.length;
}
