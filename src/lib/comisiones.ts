export interface ComLinea {
  id: string;
  clave: string | null;
  descripcion: string;
  cantidad: number | null;
  importe: number | null;
  envio: number | null;
  pct: number | null;
  comision: number | null;
}
export interface ComFactura {
  id: string;
  factura: string | null;
  cliente: string;
  fecha: string;
  fecha_cobro: string | null;
  moneda: string;
  monto: number | null;
  pagada: boolean;
  revisada: boolean;
  /** Pago identificado tarde en Conciliaciones: % que se le baja a la comision y quincena en que se paga. */
  descuento: number;
  quincena: string | null;
  /** Quincena (10 o 25) en que se paga su comision, segun cuando se registro pagada. */
  corte: string | null;
  /** Esa quincena ya se le pago al vendedor. */
  cortePagada: boolean;
  lineas: ComLinea[];
  comision: number;
  faltan: number;
}
export interface ComVendedor {
  id: string;
  nombre: string;
  facturas: ComFactura[];
}

/**
 * Quincenas de comision: se pagan el 10 y el 25. Entra a la quincena del 10 lo que se registro pagado antes
 * del 10 a las 10:00 am; a la del 25, del 10 a las 10:00 am al 25 a las 10:00 am; despues, al 10 del mes siguiente.
 * Fechas como "YYYY-MM-DD"; la hora es la de la empresa.
 */
export function corteDe(anio: number, mes: number, dia: number, hora: number, minuto = 0): string {
  const f = (a: number, m: number, d: number) => `${a}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const antes10 = hora < 10;
  void minuto;
  if (dia < 10 || (dia === 10 && antes10)) return f(anio, mes, 10);
  if (dia < 25 || (dia === 25 && antes10)) return f(anio, mes, 25);
  return mes === 12 ? f(anio + 1, 1, 10) : f(anio, mes + 1, 10);
}
export function corteSiguiente(c: string): string {
  const [a, m, d] = c.split("-").map(Number);
  if (d === 10) return `${c.slice(0, 8)}25`;
  return m === 12 ? `${a + 1}-01-10` : `${a}-${String(m + 1).padStart(2, "0")}-10`;
}
export function cortePrevio(c: string): string {
  const [a, m, d] = c.split("-").map(Number);
  if (d === 25) return `${c.slice(0, 8)}10`;
  return m === 1 ? `${a - 1}-12-25` : `${a}-${String(m - 1).padStart(2, "0")}-25`;
}

/**
 * Dia en que se le paga al vendedor la quincena que cierra en ese corte: la del 10 se paga el 15 y la del 25
 * el 30 (o el ultimo dia del mes). Si cae en fin de semana, el dia habil mas cercano (sabado -> viernes,
 * domingo -> lunes, o viernes si el lunes ya es otro mes).
 */
export function diaPago(corte: string): string {
  const [a, m, d] = corte.split("-").map(Number);
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  const f = new Date(Date.UTC(a, m - 1, d === 10 ? 15 : Math.min(30, ultimo)));
  const dow = f.getUTCDay();
  if (dow === 6) f.setUTCDate(f.getUTCDate() - 1);
  // Domingo: el lunes, salvo que ya sea otro mes (entonces el viernes).
  if (dow === 0) f.setUTCDate(f.getUTCDate() + (f.getUTCDate() === ultimo && d === 25 ? -2 : 1));
  return f.toISOString().slice(0, 10);
}

/** Quien ve la pantalla: el vendedor (las suyas, las llena), la jefa (todas, corrige y revisa) o la gerente (solo revisadas, solo totales). */
export type ModoComisiones = "vendedor" | "jefa" | "gerente";

/** Renglon de la venta guardado y renglon leido de la factura, para volver a sacar el importe. */
export type RenglonVenta = { id: string; clave: string | null; descripcion: string; cantidad: number | null };
export type RenglonLeido = { clave: string | null; descripcion: string; cantidad: number | null; importe?: number | null };

const norm = (s: string | null | undefined) => (s ?? "").toUpperCase().replace(/\s+/g, " ").trim();
const mismaCant = (a: number | null, b: number | null) => a == null || b == null || Math.abs(Math.ceil(b) - a) < 0.01 || Math.abs(a - b) < 0.01;

/**
 * Empareja los articulos guardados de una venta con los renglones leidos de su factura y regresa el
 * importe de cada uno (solo los que se pudieron emparejar con seguridad).
 * 1) Mismo numero de renglones y todos cuadran en orden (clave o descripcion, y cantidad): por orden.
 * 2) Si no: por clave + cantidad, y luego por descripcion + cantidad.
 */
export function emparejarImportes(guardados: RenglonVenta[], leidos: RenglonLeido[]): Map<string, number> {
  const out = new Map<string, number>();
  const conImporte = leidos.filter((l) => l.importe != null && Number.isFinite(l.importe));
  const parecido = (g: RenglonVenta, l: RenglonLeido) =>
    mismaCant(g.cantidad, l.cantidad) &&
    ((!!g.clave && norm(g.clave) === norm(l.clave)) || (!!norm(g.descripcion) && (norm(l.descripcion).startsWith(norm(g.descripcion).slice(0, 40)) || norm(g.descripcion).startsWith(norm(l.descripcion).slice(0, 40)) || norm(g.descripcion) === norm(l.clave))));
  if (guardados.length === leidos.length && guardados.every((g, i) => parecido(g, leidos[i]) && leidos[i].importe != null)) {
    guardados.forEach((g, i) => out.set(g.id, Number(leidos[i].importe)));
    return out;
  }
  const usados = new Set<number>();
  for (const pasada of ["clave", "desc"] as const) {
    for (const g of guardados) {
      if (out.has(g.id)) continue;
      const j = conImporte.findIndex((l, k) => !usados.has(k) && mismaCant(g.cantidad, l.cantidad) && (pasada === "clave" ? !!g.clave && norm(g.clave) === norm(l.clave) : parecido(g, l)));
      if (j >= 0) {
        usados.add(j);
        out.set(g.id, Number(conImporte[j].importe));
      }
    }
  }
  return out;
}
