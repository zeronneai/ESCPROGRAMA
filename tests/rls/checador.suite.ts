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
const huella = (base: number) => Array.from({ length: 128 }, (_, i) => Math.sin(i * base) * 0.1);

export function checadorSuite() {
  describe.skipIf(!DATABASE_URL)("Checador con gafete o rostro", () => {
    it("QR por perfil, entrada y salida alternadas, rostro solo despues del QR y comparado en la base", async () => {
      const anon: Actor = { id: "", role: "anon" };
      const yo = await persona("comprador", "Fabián Checador");
      const otro = await persona("vendedor", "Otro Checador");
      const g = (await q(yo, "select public.mi_gafete() g")).rows[0].g;
      expect(g.token).toMatch(/^[0-9A-F]{20}$/);
      expect(await failure(q(otro, "select * from public.gafetes_todos()"))).toMatch(/comprador/);
      const todos = (await q(yo, "select * from public.gafetes_todos()")).rows;
      const tOtro = todos.find((x) => x.id === otro.id).token;
      expect(tOtro).toMatch(/^[0-9A-F]{20}$/);
      expect((await q(anon, "select public.checador_qr('NOEXISTE') r")).rows[0].r.error).toMatch(/válido/);
      // Rostro antes del QR: no se deja.
      expect((await q(anon, "select public.checador_registrar_rostro($1, $2::jsonb) r", [g.token, JSON.stringify([huella(1), huella(1.01), huella(0.99)])])).rows[0].r.error).toMatch(/Primero/);
      const e = (await q(anon, "select public.checador_qr($1) r", ["ESC-CHK:" + g.token])).rows[0].r;
      expect(e).toMatchObject({ nombre: "Fabián Checador", tipo: "entrada", repetida: false, rostro: false });
      expect((await q(anon, "select public.checador_qr($1) r", [g.token])).rows[0].r.repetida).toBe(true);
      expect((await q(anon, "select public.checador_registrar_rostro($1, $2::jsonb) r", [g.token, JSON.stringify([huella(1), huella(1.01), huella(0.99)])])).rows[0].r.ok).toBe(true);
      // El otro registra su rostro tambien.
      await q(anon, "select public.checador_qr($1)", [tOtro]);
      await q(anon, "select public.checador_registrar_rostro($1, $2::jsonb)", [tOtro, JSON.stringify([huella(3), huella(3.02), huella(2.98)])]);
      // Ya paso el minuto: la siguiente es salida, con rostro.
      await q("postgres", "update public.checador_registros set at = at - interval '2 minutes' where profile_id = any($1)", [[yo.id, otro.id]]);
      const r = (await q(anon, "select public.checador_rostro($1::float8[]) r", [huella(1.005)])).rows[0].r;
      expect(r).toMatchObject({ nombre: "Fabián Checador", tipo: "salida" });
      expect((await q(anon, "select public.checador_rostro($1::float8[]) r", [huella(7)])).rows[0].r.error).toBeTruthy();
      // Nadie lee las huellas ni los registros sin permiso.
      expect(await failure(q(anon, "select * from public.checador_rostros"))).toMatch(/permission/);
      expect(await failure(q(yo, "select * from public.checador_rostros"))).toMatch(/permission/);
      expect((await q(otro, "select * from public.checador_registros where profile_id=$1", [yo.id])).rowCount).toBe(0);
      expect((await q(yo, "select * from public.checador_registros where profile_id=$1", [otro.id])).rowCount).toBeGreaterThan(0);
      expect((await q(anon, "select * from public.checador_hoy()")).rowCount).toBeGreaterThan(0);
      // Foto: cada quien la suya; el comprador la de cualquiera.
      const foto = "data:image/jpeg;base64,AAAA";
      await q(otro, "select public.gafete_foto_guardar($1, $2)", [otro.id, foto]);
      expect(await failure(q(otro, "select public.gafete_foto_guardar($1, $2)", [yo.id, foto]))).toMatch(/comprador/);
      expect(await failure(q(otro, "select public.gafete_foto_guardar($1, $2)", [otro.id, "http://x"]))).toMatch(/válida/);
      await q(yo, "select public.gafete_foto_guardar($1, $2)", [otro.id, null]);
      await q(yo, "select public.gafete_foto_guardar($1, $2)", [yo.id, foto]);
      expect((await q(yo, "select public.mi_gafete() g")).rows[0].g.foto).toBe(foto);
      expect((await q(yo, "select foto from public.gafetes_todos() where id=$1", [otro.id])).rows[0].foto).toBeNull();
      // Datos de la vuelta.
      await q(otro, "select public.gafete_datos_guardar($1, $2::jsonb)", [otro.id, JSON.stringify({ emergencia_nombre: "  Ana ", emergencia_telefono: "614 123 4567", sangre: "O+", alergias: "" })]);
      expect(await failure(q(otro, "select public.gafete_datos_guardar($1, $2::jsonb)", [otro.id, JSON.stringify({ sangre: "Z" })]))).toMatch(/sangre/);
      expect(await failure(q(otro, "select public.gafete_datos_guardar($1, $2::jsonb)", [yo.id, "{}"]))).toMatch(/comprador/);
      expect((await q(yo, "select datos from public.gafetes_todos() where id=$1", [otro.id])).rows[0].datos).toEqual({ emergencia_nombre: "Ana", emergencia_telefono: "614 123 4567", sangre: "O+" });
      await q("postgres", "delete from public.checador_rostros where profile_id = any($1)", [[yo.id, otro.id]]);
    });
  });
}
