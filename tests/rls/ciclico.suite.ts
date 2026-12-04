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

export function ciclicoSuite() {
  describe.skipIf(!DATABASE_URL)("Inventario ciclico ABC", () => {
    it("almacen guarda columnas que se suman con la misma hora, abre el ciclo de la clase con 20 dias y lo cierra; otros solo consultan", async () => {
      const alm = await persona("almacen", "Miguel Ciclico");
      const vend = await persona("vendedor", "Vend Ciclico");
      const ger = await persona("gerente", "Ger Ciclico");
      await q("postgres", "delete from public.inv_ciclos");
      const a = (await q("postgres", "select clave from public.inv_abc where clase='A' order by rango limit 2")).rows.map((r) => r.clave);
      const c = (await q("postgres", "select clave from public.inv_abc where clase='C' order by rango limit 1")).rows[0].clave;
      expect((await q(vend, "select clave from public.inv_abc limit 1")).rowCount).toBe(0);
      expect((await q(ger, "select clave from public.inv_abc")).rowCount).toBe(605);
      const R = (x: unknown) => JSON.stringify(x);
      expect(await failure(q(ger, "select public.inv_ciclico_guardar($1::jsonb)", [R([{ clave: a[0], columnas: [1] }])]))).toMatch(/almac/);
      expect(await failure(q(alm, "select public.inv_ciclico_guardar($1::jsonb)", [R([{ clave: "NO-EXISTE", columnas: [1] }])]))).toMatch(/clasificaci/);
      expect(await failure(q(alm, "select public.inv_ciclico_guardar($1::jsonb)", [R([{ clave: a[0], columnas: [-1] }])]))).toMatch(/negativo/);
      const g = (await q(alm, "select public.inv_ciclico_guardar($1::jsonb) as r", [R([{ clave: a[0], columnas: [10, "", 5.5] }, { clave: a[1], columnas: ["", ""] }, { clave: c.toLowerCase(), columnas: [3] }])])).rows[0].r;
      expect(g.renglones).toBe(2);
      const ct = (await q(ger, "select c.clave, c.columnas::text, c.total::float as total, g.guardado_at, g.guardado_nombre from public.inv_ciclo_conteos c join public.inv_ciclo_guardados g on g.id=c.guardado_id where c.guardado_id=$1 order by c.clave", [g.id])).rows;
      expect(ct.find((r) => r.clave === a[0])).toMatchObject({ columnas: "{10.000,5.500}", total: 15.5, guardado_nombre: "Miguel Ciclico" });
      const ciclos = (await q(alm, "select clase, extract(day from limite_at - iniciado_at)::int as dias, id from public.inv_ciclos where cerrado_at is null order by clase")).rows;
      expect(ciclos.map((r) => [r.clase, r.dias])).toEqual([["A", 20], ["C", 20]]);
      // Un segundo guardado de la clase A usa el mismo ciclo
      await q(alm, "select public.inv_ciclico_guardar($1::jsonb)", [R([{ clave: a[1], columnas: [2] }])]);
      expect((await q(alm, "select count(*)::int n from public.inv_ciclos where clase='A'")).rows[0].n).toBe(1);
      expect(await failure(q(ger, "select public.inv_ciclico_cerrar($1)", [ciclos[0].id]))).toMatch(/almac/);
      await q(alm, "select public.inv_ciclico_cerrar($1)", [ciclos[0].id]);
      expect(await failure(q(alm, "select public.inv_ciclico_cerrar($1)", [ciclos[0].id]))).toMatch(/cerrado/);
      await q(alm, "select public.inv_ciclico_guardar($1::jsonb)", [R([{ clave: a[0], columnas: [7] }])]);
      expect((await q(alm, "select count(*)::int n from public.inv_ciclos where clase='A'")).rows[0].n).toBe(2);
      expect(await failure(q(alm, "insert into public.inv_ciclo_guardados (renglones) values (1)"))).toMatch(/permission|row-level/);
    });
  });
}
