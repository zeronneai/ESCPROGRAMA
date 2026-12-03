import { describe, expect, it } from "vitest";
import { carteraPorMes, type VentaCartera } from "@/lib/stats/cartera-mes";

const v = (o: Partial<VentaCartera>): VentaCartera => ({ id: Math.random().toString(), vendedor_id: "s", factura: "F1", cliente: "C", monto: 1000, moneda: "MXN", pago: "credito", vence: "2026-10-15", porcentaje_cobrado: 0, fecha_cobro: null, cancelada_at: null, ...o });

describe("cartera vencida por mes de vencimiento (historica)", () => {
  it("lo que se vencio se queda marcado aunque despues se pague", () => {
    const r = carteraPorMes([
      v({ vence: "2026-10-15", monto: 1000 }), // sigue vencida
      v({ vence: "2026-10-20", monto: 3000, porcentaje_cobrado: 100, fecha_cobro: "2026-10-18" }), // a tiempo
      v({ vence: "2026-10-10", monto: 2000, porcentaje_cobrado: 100, fecha_cobro: "2026-11-02" }), // tarde
      v({ vence: "2026-11-05", monto: 2000, porcentaje_cobrado: 50 }), // abono: 1000 a tiempo, 1000 vencido
      v({ vence: "2026-12-10", monto: 500 }), // por vencer
      v({ vence: "2026-12-01", monto: 400 }), // vencida de este mes
      v({ vence: "2026-10-01", monto: 999, pago: "contado" }),
      v({ vence: "2026-10-01", monto: 999, cancelada_at: "x" }),
      v({ vence: "2026-10-01", monto: 999, moneda: "USD" }),
    ], "2026-12-03", "MXN", 3);
    expect(r.map((x) => x.mes)).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(r[0]).toMatchObject({ total: 6000, aTiempo: 3000, pagadoTarde: 2000, vencido: 1000, pct: 50 });
    expect(r[0].pctHoy).toBeCloseTo(16.67, 1);
    expect(r[0].facturas.map((f) => [f.saldo, f.dias])).toEqual([[1000, 49], [0, 23]]);
    expect(r[1]).toMatchObject({ total: 2000, aTiempo: 1000, vencido: 1000, pct: 50 });
    expect(r[2]).toMatchObject({ total: 900, vencido: 400, porVencer: 500 });
    expect(carteraPorMes([v({ moneda: "USD", vence: "2026-11-01" })], "2026-12-03", "USD", 2)[0].vencido).toBe(1000);
  });
});
