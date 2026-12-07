import { describe, expect, it } from "vitest";
import { corteDe, cortePrevio, corteSiguiente } from "@/lib/comisiones";

describe("quincenas de comision (10 y 25 a las 10 am)", () => {
  it("corte segun el dia y la hora en que se registro pagada", () => {
    expect(corteDe(2026, 12, 10, 9, 59)).toBe("2026-12-10");
    expect(corteDe(2026, 12, 10, 10, 0)).toBe("2026-12-25");
    expect(corteDe(2026, 12, 25, 9, 0)).toBe("2026-12-25");
    expect(corteDe(2026, 12, 25, 10, 0)).toBe("2027-01-10");
    expect(corteDe(2026, 11, 3, 15)).toBe("2026-11-10");
  });
  it("siguiente y anterior", () => {
    expect(corteSiguiente("2026-12-10")).toBe("2026-12-25");
    expect(corteSiguiente("2026-12-25")).toBe("2027-01-10");
    expect(cortePrevio("2027-01-10")).toBe("2026-12-25");
    expect(cortePrevio("2026-12-25")).toBe("2026-12-10");
  });
});

describe("dia de pago (15 y 30, el habil mas cercano)", () => {
  it("corte del 10 se paga el 15; del 25, el 30", async () => {
    const { diaPago } = await import("@/lib/comisiones");
    expect(diaPago("2026-12-10")).toBe("2026-12-15"); // martes
    expect(diaPago("2026-12-25")).toBe("2026-12-30"); // miercoles
    expect(diaPago("2026-11-25")).toBe("2026-11-30"); // lunes
    expect(diaPago("2027-02-25")).toBe("2027-02-26"); // 28 feb domingo: el lunes ya es marzo -> viernes
    expect(diaPago("2026-11-10")).toBe("2026-11-16"); // 15 domingo -> lunes
    expect(diaPago("2026-08-10")).toBe("2026-08-14"); // 15 sabado -> viernes
  });
});
