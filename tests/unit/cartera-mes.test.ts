import { describe, expect, it } from "vitest";
import { carteraPorMes, type VentaCartera } from "@/lib/stats/cartera-mes";

const v = (o: Partial<VentaCartera>): VentaCartera => ({ id: Math.random().toString(), vendedor_id: "s", factura: "F1", cliente: "C", monto: 1000, moneda: "MXN", pago: "credito", vence: "2026-10-15", porcentaje_cobrado: 0, cancelada_at: null, ...o });

describe("cartera vencida por mes de vencimiento", () => {
  it("agrupa por el mes en que vence y calcula el % vencido", () => {
    const r = carteraPorMes([
      v({ vence: "2026-10-15", monto: 1000 }),
      v({ vence: "2026-10-20", monto: 3000, porcentaje_cobrado: 100 }),
      v({ vence: "2026-11-05", monto: 2000, porcentaje_cobrado: 50 }),
      v({ vence: "2026-12-10", monto: 500 }),
      v({ vence: "2026-12-01", monto: 400 }),
      v({ vence: "2026-10-01", monto: 999, pago: "contado" }),
      v({ vence: "2026-10-01", monto: 999, cancelada_at: "x" }),
      v({ vence: "2026-10-01", monto: 999, moneda: "USD" }),
    ], "2026-12-03", "MXN", 3);
    expect(r.map((x) => x.mes)).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(r[0]).toMatchObject({ total: 4000, cobrado: 3000, vencido: 1000, pct: 25 });
    expect(r[0].facturas).toHaveLength(1);
    expect(r[1]).toMatchObject({ total: 2000, cobrado: 1000, vencido: 1000, pct: 50 });
    expect(r[2]).toMatchObject({ total: 900, vencido: 400, porVencer: 500 });
    expect(r[2].facturas[0].dias).toBe(2);
    expect(carteraPorMes([v({ moneda: "USD", vence: "2026-11-01" })], "2026-12-03", "USD", 2)[0].vencido).toBe(1000);
  });
});
