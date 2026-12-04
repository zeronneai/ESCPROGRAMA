/** Tipos de empresa para el mapa de clientes (la IA elige uno de estos). */
export const GIROS = [
  "Manufactura electrónica",
  "Manufactura automotriz",
  "Manufactura aeroespacial",
  "Manufactura médica",
  "Otra manufactura / maquila",
  "Salud (hospital, clínica, laboratorio)",
  "Alimentos y bebidas",
  "Construcción e industria pesada",
  "Minería y energía",
  "Gobierno y educación",
  "Comercio y distribución",
  "Servicios (limpieza, hotel, restaurante)",
  "Agropecuario",
  "Otro / no identificado",
] as const;

/** Un color por vendedor (en orden fijo; el vendedor conserva su color aunque se filtre). */
export const COLORES_VENDEDOR = ["#2563eb", "#dc2626", "#16a34a", "#9333ea", "#ea580c", "#0891b2", "#db2777", "#a16207", "#4f46e5", "#65a30d", "#0f766e", "#7c2d12"];

export interface ClienteMapa {
  id: string;
  nombre: string;
  matriz: string | null;
  direccion: string | null;
  lat: number | null;
  lng: number | null;
  ciudad: string | null;
  estado: string | null;
  pais: string | null;
  cp: string | null;
  exactitud: string | null;
  geo_error: string | null;
  geo_at: string | null;
  giro_tipo: string | null;
  giro_detalle: string | null;
  giro_vendedor: string | null;
  facturas: number;
  monto_mxn: number;
  monto_usd: number;
  ultima: string | null;
  vendedores: { id: string; n: number }[] | null;
}

const sinAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export const esChihuahua = (c: Pick<ClienteMapa, "estado">) => !!c.estado && sinAcentos(c.estado).includes("chihuahua");

// Centro de la ciudad de Chihuahua (Plaza de Armas).
const CENTRO = { lat: 28.6353, lng: -106.0889 };
const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const r = Math.PI / 180;
  const x = (b.lng - a.lng) * r * Math.cos(((a.lat + b.lat) / 2) * r);
  const y = (b.lat - a.lat) * r;
  return Math.hypot(x, y) * 6371;
};

/**
 * Zona del cliente: en la ciudad de Chihuahua, Centro / Norte / Sur / Oriente / Poniente (segun donde queda
 * respecto a la Plaza de Armas); en el resto del estado, su ciudad; fuera, el estado o el pais.
 */
export function zonaDe(c: Pick<ClienteMapa, "lat" | "lng" | "ciudad" | "estado" | "pais">): string {
  if (c.lat == null || c.lng == null) return "Sin ubicar";
  if (c.pais && !/m[eé]xico/i.test(c.pais)) return c.pais;
  if (!esChihuahua(c)) return c.estado ?? "Otro estado";
  const ciudad = c.ciudad ?? "";
  const capital = sinAcentos(ciudad) === "chihuahua" || km(c as { lat: number; lng: number }, CENTRO) < 14;
  if (!capital) return ciudad || "Chihuahua (estado)";
  if (km(c as { lat: number; lng: number }, CENTRO) < 2.5) return "Chihuahua · Centro";
  const ang = (Math.atan2(c.lat - CENTRO.lat, (c.lng - CENTRO.lng) * Math.cos((CENTRO.lat * Math.PI) / 180)) * 180) / Math.PI;
  if (ang >= 45 && ang < 135) return "Chihuahua · Norte";
  if (ang >= -45 && ang < 45) return "Chihuahua · Oriente";
  if (ang >= -135 && ang < -45) return "Chihuahua · Sur";
  return "Chihuahua · Poniente";
}
