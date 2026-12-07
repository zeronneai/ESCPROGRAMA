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
