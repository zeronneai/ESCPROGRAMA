import { describe, expect, it } from "vitest";
import { aHora, aMin, armarRutas, mejorOrden, recorrer, recorrerTramos, type Parada } from "@/lib/rutas";

const base = { lat: 28.6795, lng: -106.0802 };
const p = (id: string, lat: number, lng: number, hasta?: string, desde?: string): Parada => ({ id, lat, lng, hasta: aMin(hasta), desde: aMin(desde) });

describe("rutas de reparto", () => {
  it("horas", () => {
    expect(aMin("09:30")).toBe(570);
    expect(aMin("")).toBeNull();
    expect(aHora(570.4)).toBe("09:30");
  });
  it("ordena por cercania cuando no hay horarios", () => {
    const lejos = p("lejos", 28.605, -106.035), cerca = p("cerca", 28.672, -106.079), medio = p("medio", 28.636, -106.076);
    expect(mejorOrden(base, [lejos, cerca, medio], 540).map((x) => x.id)).toEqual(["cerca", "medio", "lejos"]);
  });
  it("pasa primero por quien cierra temprano aunque quede mas lejos", () => {
    const lejos = p("lejos", 28.605, -106.035, "09:40"), cerca = p("cerca", 28.672, -106.079), medio = p("medio", 28.636, -106.076);
    const orden = mejorOrden(base, [cerca, medio, lejos], 540);
    expect(orden[0].id).toBe("lejos");
    expect(recorrer(base, orden, 540).tarde).toBe(0);
    expect(recorrer(base, [cerca, medio, lejos], 540).tarde).toBe(1);
  });
  it("espera a que abra el cliente", () => {
    const r = recorrer(base, [p("a", 28.672, -106.079, undefined, "11:00")], 540);
    expect(aHora(r.paradas[0].llega)).toBe("11:00");
    expect(r.paradas[0].espera).toBeGreaterThan(60);
  });
  it("con dos camiones reparte por zonas, respeta el camion fijo y no pierde paradas", () => {
    const ps = [p("n1", 28.712, -106.113), p("n2", 28.72, -106.12), p("s1", 28.605, -106.035), p("s2", 28.61, -106.04), p("c", 28.636, -106.076)];
    const [a, b] = armarRutas(base, ps, 2, 540);
    expect([...a.orden, ...b.orden].map((x) => x.id).sort()).toEqual(["c", "n1", "n2", "s1", "s2"]);
    const deN1 = a.orden.some((x) => x.id === "n1") ? a : b;
    expect(deN1.orden.some((x) => x.id === "n2")).toBe(true);
    expect(deN1.orden.some((x) => x.id === "s1")).toBe(false);
    const fijo = armarRutas(base, ps, 2, 540, { n1: 2, s1: 2 });
    expect(fijo[1].orden.map((x) => x.id)).toEqual(expect.arrayContaining(["n1", "s1"]));
    expect(armarRutas(base, ps, 1, 540)).toHaveLength(1);
    expect(armarRutas(base, [], 2, 540).map((r) => r.orden.length)).toEqual([0, 0]);
  });
  it("con mas de 8 paradas tambien arma la ruta completa", () => {
    const ps = Array.from({ length: 12 }, (_, i) => p(`x${i}`, 28.6 + (i % 4) * 0.03, -106.13 + Math.floor(i / 4) * 0.04));
    expect(mejorOrden(base, ps, 540)).toHaveLength(12);
  });
  it("con tiempos reales por tramo (Google) calcula llegadas, esperas, tarde y regreso", () => {
    const r = recorrerTramos([p("a", 0, 0, "09:15"), p("b", 0, 0, undefined, "10:00")], [{ min: 20, km: 8 }, { min: 10, km: 4 }, { min: 15, km: 6 }], 540);
    expect(r.paradas.map((x) => aHora(x.llega))).toEqual(["09:20", "10:00"]);
    expect(r.paradas[0].tarde).toBe(true);
    expect(Math.round(r.paradas[1].espera)).toBe(18);
    expect(r.km).toBe(18);
    expect(aHora(r.regreso)).toBe("10:27");
  });
});
