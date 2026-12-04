import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DATABASE_URL, as, failure, type Actor } from "./helpers";

const q = (actor: Actor, sql: string, params: unknown[] = []) => as(actor, (x) => x(sql, params));
async function persona(rol: string, nombre: string): Promise<Actor & { id: string }> {
  const id = randomUUID();
  await q("postgres", "insert into auth.users (id, email) values ($1, $2)", [id, `${id}@esc.test`]);
  await q("postgres", "insert into public.profiles (id, nombre, correo, rol, must_change_password) values ($1,$2,$3,$4,false)", [id, nombre, `${id}@esc.test`, rol]);
  return { id, role: "authenticated" };
}

export function mapaSuite() {
  describe.skipIf(!DATABASE_URL)("Mapa de clientes", () => {
    it("junta facturas por cliente y vendedor, guarda ubicacion y giro sin pisar lo manual, y solo lo ven ventas/gerencia", async () => {
      const v1 = await persona("vendedor", "Vend Mapa 1");
      const v2 = await persona("vendedor", "Vend Mapa 2");
      const ger = await persona("gerente", "Ger Mapa");
      const alm = await persona("almacen", "Alm Mapa");
      const tag = randomUUID().slice(0, 6);
      const c = (await q("postgres", "insert into public.customers (nombre, tipo, direccion, giro) values ($1,'cliente','Av. Tecnológico 4500, Chihuahua','maquila') returning id", [`Cliente Mapa ${tag}`])).rows[0].id;
      const ins = (vend: string, monto: number, mon: string, f: string) =>
        q("postgres", "insert into public.ventas (customer_id, monto, subtotal, moneda, pago, factura, fecha, vendedor_id) values ($1,$2,$3,$4,'contado',$5,'2026-11-20',$6)", [c, monto * 1.16, monto, mon, f, vend]);
      await ins(v1.id, 1000, "MXN", `MA-${tag}-1`);
      await ins(v1.id, 500, "MXN", `MA-${tag}-2`);
      await ins(v2.id, 200, "USD", `MA-${tag}-3`);
      expect(await failure(q(alm, "select * from public.mapa_clientes()"))).toMatch(/permiso/);
      expect(await failure(q(alm, "select * from public.mapa_pendientes(5)"))).toMatch(/permiso/);
      const pend = (await q(v1, "select * from public.mapa_pendientes(5, $1)", [c])).rows;
      expect(pend[0]).toMatchObject({ falta_geo: true, falta_giro: true, giro_vendedor: "maquila" });
      await q(v1, "select public.mapa_guardar($1, $2::jsonb)", [c, JSON.stringify({ geo: { lat: 28.65, lng: -106.1, ciudad: "Chihuahua", estado: "Chihuahua", pais: "México", fuente: "google" }, giro: { giro: "Manufactura automotriz", detalle: "Arneses", fuente: "ia" } })]);
      const r = (await q(ger, "select * from public.mapa_clientes() where id=$1", [c])).rows[0];
      expect(r).toMatchObject({ facturas: 3, lat: 28.65, ciudad: "Chihuahua", giro_tipo: "Manufactura automotriz", giro_vendedor: "maquila" });
      expect(Number(r.monto_mxn)).toBe(1500);
      expect(Number(r.monto_usd)).toBe(200);
      expect(r.vendedores).toEqual([{ id: v1.id, n: 2 }, { id: v2.id, n: 1 }]);
      expect((await q(ger, "select * from public.mapa_pendientes(5, $1)", [c])).rowCount).toBe(0);
      // Lo manual no lo pisa la busqueda automatica.
      await q(ger, "select public.mapa_guardar($1, $2::jsonb)", [c, JSON.stringify({ geo: { lat: 28.7, lng: -106.2, fuente: "manual" } })]);
      await q(v1, "select public.mapa_guardar($1, $2::jsonb)", [c, JSON.stringify({ geo: { lat: 1, lng: 1, fuente: "google" } })]);
      expect((await q(ger, "select lat from public.mapa_clientes() where id=$1", [c])).rows[0].lat).toBe(28.7);
    });
  });
}
