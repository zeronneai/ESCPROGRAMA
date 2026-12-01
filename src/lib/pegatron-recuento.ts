/** Recuento por articulo de lo que falta por pedir en los pedidos de Pegatron. */

const CLAVE_RE = /\b(?:ESC-[A-Z0-9][A-Z0-9.\-/]*|MSR-65P?(?![A-Z0-9]))/i;

/** Clave ESC que viene en el texto del articulo ("ESC-GNPF-L · Guante..."), o null. */
export function claveDeArticulo(texto: string): string | null {
  const m = texto.match(CLAVE_RE);
  return m ? m[0].toUpperCase().replace(/[.,;:]+$/, "") : null;
}

/** Numero de parte de Pegatron sin espacios ni guiones (48E1 - 009B000 = 48E1-009B000). */
export const parteNorm = (p: string | null | undefined) => (p ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();

export interface LineaRecuento {
  id: string;
  articulo_esc: string;
  cantidad: number | string;
  unidad: string | null;
  entrega?: string | null;
  pedido_at: string | null;
  de_inventario?: boolean;
  /** Lo que ya hay en inventario para este renglon (si no alcanza, se pide lo demas). */
  inventario_cantidad?: number | string | null;
  /** Numero de parte de Pegatron (junta los renglones aunque el texto venga distinto). */
  numero_parte?: string | null;
  po: string;
  oc_id: string;
}

export interface FilaRecuento {
  /** Llave del renglon: numero de parte (normalizado), si no la clave ESC, si no el texto. */
  key: string;
  /** Numero de parte de Pegatron tal como viene (si trae). */
  parte: string | null;
  clave: string | null;
  articulo: string;
  cantidades: { unidad: string; total: number }[];
  ocs: { id: string; po: string }[];
  entrega: string | null;
  lineas: string[];
  /** Lo que ya se aparto del inventario (renglones que no alcanzaron). */
  apartado: number;
  /** Solo en resueltos: renglones pedidos y surtidos del inventario. */
  pedidos?: number;
  deInventario?: number;
}

/** Agrupa los renglones pendientes por articulo (por clave si la tiene, si no por el texto). */
/** resueltos: los ya pedidos o surtidos del inventario (siguen a la vista hasta que se facture la orden). */
export function recuentoPorArticulo(lineas: LineaRecuento[], resueltos = false): FilaRecuento[] {
  const mapa = new Map<string, FilaRecuento>();
  for (const l of lineas) {
    if (!!l.pedido_at !== resueltos) continue;
    const clave = claveDeArticulo(l.articulo_esc);
    const parte = parteNorm(l.numero_parte);
    const key = parte ? `P:${parte}` : clave ?? norm(l.articulo_esc);
    const f = mapa.get(key) ?? { key, parte: l.numero_parte?.trim() || null, clave, articulo: l.articulo_esc, cantidades: [], ocs: [], entrega: null, lineas: [], apartado: 0 };
    const u = (l.unidad ?? "").trim().toUpperCase() || "PZA";
    const hay = resueltos ? 0 : Math.min(Number(l.inventario_cantidad ?? 0), Number(l.cantidad));
    const falta = Number(l.cantidad) - hay;
    f.apartado += hay;
    const c = f.cantidades.find((x) => x.unidad === u);
    if (c) c.total += falta;
    else f.cantidades.push({ unidad: u, total: falta });
    if (!f.ocs.some((o) => o.id === l.oc_id)) f.ocs.push({ id: l.oc_id, po: l.po });
    if (l.entrega && (!f.entrega || l.entrega < f.entrega)) f.entrega = l.entrega;
    f.lineas.push(l.id);
    if (resueltos) {
      if (l.de_inventario) f.deInventario = (f.deInventario ?? 0) + 1;
      else f.pedidos = (f.pedidos ?? 0) + 1;
    }
    mapa.set(key, f);
  }
  return [...mapa.values()].sort((a, b) => (a.entrega ?? "9999").localeCompare(b.entrega ?? "9999") || a.articulo.localeCompare(b.articulo));
}
