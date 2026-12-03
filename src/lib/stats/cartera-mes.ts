/**
 * Cartera vencida por mes de VENCIMIENTO (el mes en que cayo el limite de credito de cada factura).
 * Solo facturas a credito no canceladas. Montos con IVA (lo que paga el cliente). Pesos y dolares por separado.
 *  - total: lo que vencia ese mes.
 *  - cobrado: lo que de eso ya se cobro.
 *  - vencido: lo que no se ha cobrado y ya paso su fecha.
 *  - porVencer: lo que no se ha cobrado pero todavia no llega su fecha (solo el mes actual o futuros).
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
  cancelada_at: string | null;
}
export interface FacturaVencida { id: string; factura: string | null; cliente: string | null; vendedor_id: string; vence: string; saldo: number; total: number; dias: number }
export interface MesCartera {
  mes: string; // YYYY-MM
  total: number;
  cobrado: number;
  vencido: number;
  porVencer: number;
  /** % del total del mes que esta vencido (sin cobrar). */
  pct: number;
  facturas: FacturaVencida[];
}

const dias = (desde: string, hasta: string) => Math.max(0, Math.round((Date.parse(`${hasta}T12:00:00Z`) - Date.parse(`${desde}T12:00:00Z`)) / 86_400_000));

export function carteraPorMes(ventas: VentaCartera[], hoy: string, moneda: "MXN" | "USD", meses = 12): MesCartera[] {
  const mesHoy = hoy.slice(0, 7);
  const [y, m] = mesHoy.split("-").map(Number);
  const lista: string[] = [];
  for (let i = meses - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    lista.push(d.toISOString().slice(0, 7));
  }
  const res = new Map(lista.map((k) => [k, { mes: k, total: 0, cobrado: 0, vencido: 0, porVencer: 0, pct: 0, facturas: [] as FacturaVencida[] }]));
  for (const v of ventas) {
    if (v.cancelada_at || v.pago !== "credito" || !v.vence) continue;
    if ((v.moneda === "USD" ? "USD" : "MXN") !== moneda) continue;
    const r = res.get(v.vence.slice(0, 7));
    if (!r) continue;
    const total = Math.max(0, Number(v.monto ?? 0));
    const pct = Math.min(100, Math.max(0, Number(v.porcentaje_cobrado ?? 0)));
    const saldo = pct >= 100 ? 0 : total * (1 - pct / 100);
    r.total += total;
    r.cobrado += total - saldo;
    if (saldo <= 0.005) continue;
    if (v.vence < hoy) {
      r.vencido += saldo;
      r.facturas.push({ id: v.id, factura: v.factura, cliente: v.cliente, vendedor_id: v.vendedor_id, vence: v.vence, saldo, total, dias: dias(v.vence, hoy) });
    } else r.porVencer += saldo;
  }
  return [...res.values()].map((r) => ({ ...r, pct: r.total > 0 ? (r.vencido / r.total) * 100 : 0, facturas: r.facturas.sort((a, b) => b.saldo - a.saldo) }));
}
