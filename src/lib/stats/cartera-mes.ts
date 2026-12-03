/**
 * Cartera vencida por mes de VENCIMIENTO (el mes en que cayo el limite de credito de cada factura).
 * Es historica: lo que se vencio en un mes se queda marcado aunque despues se pague.
 * Solo facturas a credito no canceladas. Montos con IVA (lo que paga el cliente). Pesos y dolares por separado.
 *  - aTiempo: se cobro a mas tardar el dia que vencia.
 *  - pagadoTarde: se vencio y despues se cobro.
 *  - vencido: se vencio y sigue sin cobrarse.
 *  - porVencer: todavia no llega su fecha y no se ha cobrado (mes actual o futuros).
 *  - pct: % del mes que se vencio (pagadoTarde + vencido) / total. No baja cuando se cobra.
 * Abonos parciales: lo ya abonado de una factura que sigue abierta cuenta como cobrado a tiempo (el portal no
 * guarda la fecha de cada abono en la venta); lo que falta, como vencido.
 */
export interface VentaCartera {
  id: string;
  vendedor_id: string;
  factura: string | null;
  cliente: string | null;
  monto: number | string | null;
  moneda: string;
  pago: string | null;
  vence: string | null;
  porcentaje_cobrado: number | string;
  fecha_cobro?: string | null;
  cancelada_at: string | null;
}
export interface FacturaVencida {
  id: string;
  factura: string | null;
  cliente: string | null;
  vendedor_id: string;
  vence: string;
  /** Lo que se vencio (con IVA). */
  monto: number;
  /** Lo que todavia falta cobrar (0 si ya se pago tarde). */
  saldo: number;
  total: number;
  /** Dias de atraso: hasta hoy si sigue sin cobrar, o hasta el dia que se cobro. */
  dias: number;
  cobrada: string | null;
}
export interface MesCartera {
  mes: string; // YYYY-MM
  total: number;
  aTiempo: number;
  pagadoTarde: number;
  vencido: number;
  porVencer: number;
  /** % del mes que se vencio (aunque ya se haya cobrado). */
  pct: number;
  /** % del mes que sigue vencido hoy. */
  pctHoy: number;
  facturas: FacturaVencida[];
}

const dias = (desde: string, hasta: string) => Math.max(0, Math.round((Date.parse(`${hasta}T12:00:00Z`) - Date.parse(`${desde}T12:00:00Z`)) / 86_400_000));

export function carteraPorMes(ventas: VentaCartera[], hoy: string, moneda: "MXN" | "USD", meses = 12): MesCartera[] {
  const [y, m] = hoy.slice(0, 7).split("-").map(Number);
  const lista: string[] = [];
  for (let i = meses - 1; i >= 0; i--) lista.push(new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
  const res = new Map(lista.map((k) => [k, { mes: k, total: 0, aTiempo: 0, pagadoTarde: 0, vencido: 0, porVencer: 0, pct: 0, pctHoy: 0, facturas: [] as FacturaVencida[] }]));
  for (const v of ventas) {
    if (v.cancelada_at || v.pago !== "credito" || !v.vence) continue;
    if ((v.moneda === "USD" ? "USD" : "MXN") !== moneda) continue;
    const r = res.get(v.vence.slice(0, 7));
    if (!r) continue;
    const total = Math.max(0, Number(v.monto ?? 0));
    const pct = Math.min(100, Math.max(0, Number(v.porcentaje_cobrado ?? 0)));
    r.total += total;
    if (pct >= 100) {
      // Pagada: a tiempo si se cobro a mas tardar el dia que vencia (sin fecha de cobro se toma como a tiempo).
      if (v.fecha_cobro && v.fecha_cobro > v.vence) {
        r.pagadoTarde += total;
        r.facturas.push({ id: v.id, factura: v.factura, cliente: v.cliente, vendedor_id: v.vendedor_id, vence: v.vence, monto: total, saldo: 0, total, dias: dias(v.vence, v.fecha_cobro), cobrada: v.fecha_cobro });
      } else r.aTiempo += total;
      continue;
    }
    const saldo = total * (1 - pct / 100);
    r.aTiempo += total - saldo;
    if (v.vence < hoy) {
      r.vencido += saldo;
      r.facturas.push({ id: v.id, factura: v.factura, cliente: v.cliente, vendedor_id: v.vendedor_id, vence: v.vence, monto: saldo, saldo, total, dias: dias(v.vence, hoy), cobrada: null });
    } else r.porVencer += saldo;
  }
  return [...res.values()].map((r) => ({
    ...r,
    pct: r.total > 0 ? ((r.pagadoTarde + r.vencido) / r.total) * 100 : 0,
    pctHoy: r.total > 0 ? (r.vencido / r.total) * 100 : 0,
    facturas: r.facturas.sort((a, b) => b.saldo - a.saldo || b.monto - a.monto),
  }));
}
