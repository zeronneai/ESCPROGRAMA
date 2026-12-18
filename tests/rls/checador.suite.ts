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

    it("gafetes de gente sin portal (supervisor de almacen), puestos oficiales, CURP y NSS, y checar con QR", async () => {
      const anon: Actor = { id: "", role: "anon" };
      const sup = await persona("supervisor_almacen", "Sup Gafetes");
      const alm = await persona("almacen", "Aux Gafetes");
      const ven = await persona("vendedor", "Ven Gafetes");
      const ger = await persona("gerente", "Ger Gafetes");
      const comp = await persona("comprador", "Comp Gafetes");
      expect(await failure(q(ven, "select public.gafete_externo_alta('Juan Cargador','Chofer Repartidor')"))).toMatch(/supervisor/);
      const ext = (await q(sup, "select public.gafete_externo_alta('Juan Cargador Test','Chofer Repartidor') id")).rows[0].id;
      // 0136: corregir el nombre de alguien sin portal.
      await q(sup, "select public.gafete_nombre_guardar($1, '  Juan   Cargador Test  ')", [ext]);
      expect((await q("postgres", "select nombre from public.rrhh_empleados where id=$1", [ext])).rows[0].nombre).toBe("Juan Cargador Test");
      expect(await failure(q(ven, "select public.gafete_nombre_guardar($1, 'Otro Nombre')", [ext]))).toMatch(/supervisor/);
      expect(await failure(q(sup, "select public.gafete_nombre_guardar($1, 'J')", [ext]))).toMatch(/nombre completo/);
      // La gerente lo ve en Vacaciones (misma lista) sin fecha de ingreso.
      const rh = (await q(ger, "select nombre, puesto, jefe_rol, fecha_ingreso from public.rrhh_empleados where id=$1", [ext])).rows[0];
      expect(rh).toMatchObject({ nombre: "Juan Cargador Test", puesto: "Chofer Repartidor", jefe_rol: "supervisor_almacen", fecha_ingreso: null });
      const mios = (await q(sup, "select * from public.gafetes_personas()")).rows;
      expect(mios.find((x) => x.id === ext)).toMatchObject({ sin_portal: true, puesto: "Chofer Repartidor", falta_ingreso: true, alta_por: "Sup Gafetes" });
      expect(mios.find((x) => x.id === alm.id)).toMatchObject({ sin_portal: false, puesto: "Auxiliar de Almacén" });
      expect(mios.some((x) => x.id === ven.id)).toBe(false);
      expect(await failure(q(ven, "select * from public.gafetes_personas()"))).toMatch(/permiso/);
      const todos = (await q(comp, "select * from public.gafetes_personas()")).rows;
      // Vendedor: sale del tipo de Configurar metas (telemarketing por omision; campo = Ventas Comercial).
      expect(todos.find((x) => x.id === ven.id).puesto).toBe("Asesor de Ventas Telemarketing");
      await q("postgres", "insert into public.prospeccion_vendedor (vendedor_id, tipo) values ($1, 'campo') on conflict (vendedor_id) do update set tipo = 'campo'", [ven.id]);
      expect((await q(comp, "select puesto from public.gafetes_personas() where id=$1", [ven.id])).rows[0].puesto).toBe("Ventas Comercial");
      expect((await q(ven, "select public.mi_gafete()->>'puesto' p")).rows[0].p).toBe("Ventas Comercial");
      expect(todos.find((x) => x.id === ger.id).puesto).toBe("Gerente General");
      // Puestos: la gerente cualquiera; el supervisor solo Auxiliar/Chofer de su gente; nadie el suyo.
      await q(ger, "select public.gafete_puesto_guardar($1, 'Asesor de Ventas Telemarketing')", [ven.id]);
      expect((await q(comp, "select puesto from public.gafetes_personas() where id=$1", [ven.id])).rows[0].puesto).toBe("Asesor de Ventas Telemarketing");
      expect(await failure(q(sup, "select public.gafete_puesto_guardar($1, 'Ventas Comercial')", [ven.id]))).toMatch(/gerente/);
      expect(await failure(q(sup, "select public.gafete_puesto_guardar($1, 'Gerente General')", [alm.id]))).toMatch(/Auxiliar/);
      await q(sup, "select public.gafete_puesto_guardar($1, 'Chofer Repartidor')", [alm.id]);
      expect(await failure(q(ven, "select public.gafete_puesto_guardar($1, 'Gerente General')", [ven.id]))).toMatch(/gerente/);
      expect(await failure(q(ven, "select public.gafete_puesto_guardar($1, 'Inventado')", [alm.id]))).toMatch(/gerente/);
      // Foto y datos (con CURP y NSS) del sin portal, por su supervisor.
      await q(sup, "select public.gafete_foto_guardar($1, 'data:image/jpeg;base64,AA')", [ext]);
      await q(sup, "select public.gafete_datos_guardar($1, $2::jsonb)", [ext, JSON.stringify({ emergencia_telefono: "614 1", curp: "gome800101hchrrn09", nss: "1234-56-78901" })]);
      expect(await failure(q(sup, "select public.gafete_datos_guardar($1, $2::jsonb)", [ext, JSON.stringify({ curp: "XXX" })]))).toMatch(/CURP/);
      expect(await failure(q(sup, "select public.gafete_datos_guardar($1, $2::jsonb)", [ext, JSON.stringify({ nss: "123" })]))).toMatch(/NSS/);
      expect(await failure(q(ven, "select public.gafete_foto_guardar($1, null)", [ext]))).toMatch(/supervisor/);
      const g = (await q(comp, "select * from public.gafetes_personas() where id=$1", [ext])).rows[0];
      expect(g.datos).toEqual({ emergencia_telefono: "614 1", curp: "GOME800101HCHRRN09", nss: "12345678901" });
      // Checa con QR y registra rostro igual que todos.
      const r = (await q(anon, "select public.checador_qr($1) r", [g.token])).rows[0].r;
      expect(r).toMatchObject({ nombre: "Juan Cargador Test", tipo: "entrada", rostro: false });
      expect((await q(anon, "select public.checador_registrar_rostro($1, $2::jsonb) r", [g.token, JSON.stringify([huella(5), huella(5.01), huella(4.99)])])).rows[0].r.ok).toBe(true);
      await q("postgres", "update public.checador_registros set at = at - interval '2 minutes' where empleado_id = $1", [ext]);
      expect((await q(anon, "select public.checador_rostro($1::float8[]) r", [huella(5.003)])).rows[0].r).toMatchObject({ nombre: "Juan Cargador Test", tipo: "salida" });
      expect((await q(sup, "select count(*)::int n from public.checador_registros where empleado_id=$1", [ext])).rows[0].n).toBe(2);
      expect((await q(ven, "select count(*)::int n from public.checador_registros where empleado_id=$1", [ext])).rows[0].n).toBe(0);
      await q("postgres", "delete from public.checador_rostros where empleado_id = $1", [ext]);
    });

    it("descripciones de puesto: las suben SGI, director y gerente; todos las ven; nadie mas", async () => {
      const ger = await persona("gerente", "Ger Org");
      const ceo = await persona("ceo", "Ceo Org");
      const ven = await persona("vendedor", "Ven Org");
      const ins = (a: Actor, cat: string) =>
        q(a, "insert into public.documentos (titulo, categoria, path, nombre_archivo, puesto) values ($1, $2, 'puestos/x/a.pdf', 'a.pdf', 'Comprador') returning id", ["Descripción de puesto: Comprador", cat]);
      const d1 = (await ins(ger, "Descripción de puesto")).rows[0].id;
      await ins(ceo, "Descripción de puesto");
      expect(await failure(ins(ger, "Manual"))).toMatch(/row-level/);
      expect(await failure(ins(ven, "Descripción de puesto"))).toMatch(/row-level/);
      expect((await q(ven, "select puesto from public.documentos where id=$1", [d1])).rows[0].puesto).toBe("Comprador");
      const org = (await q(ven, "select * from public.organigrama_personas()")).rows;
      expect(org.find((x) => x.id === ger.id)).toMatchObject({ nombre: "Ger Org", puesto: "Gerente General", sin_portal: false });
      expect(org.find((x) => x.id === ceo.id).puesto).toBe("Director General");
      expect(await failure(q({ id: "", role: "anon" }, "select * from public.organigrama_personas()"))).toMatch(/permission/);
      await q("postgres", "alter table public.documentos disable trigger documentos_no_delete");
      await q("postgres", "delete from public.documentos where puesto='Comprador' and path='puestos/x/a.pdf'");
      await q("postgres", "alter table public.documentos enable trigger documentos_no_delete");
    });

    it("la gerente ve todo el portal pero solo sus propias notificaciones", async () => {
      const ger = await persona("gerente", "Ger Notis");
      const ven = await persona("vendedor", "Ven Notis");
      await q("postgres", "insert into public.notifications (user_id, tipo, titulo) values ($1, 'minuta', 'Para la gerente'), ($2, 'conciliacion', 'Para el vendedor')", [ger.id, ven.id]);
      const vistas = (await q(ger, "select titulo from public.notifications where user_id = any($1)", [[ger.id, ven.id]])).rows.map((r) => r.titulo);
      expect(vistas).toEqual(["Para la gerente"]);
    });

    it("el consumo interno del supervisor de almacen queda aprobado sin pasar por la gerente", async () => {
      const sup = await persona("supervisor_almacen", "Sup Consumo");
      const alm = await persona("almacen", "Aux Consumo");
      const a = (await q(sup, "insert into public.consumo_solicitudes (tipo, categoria, descripcion, motivo, cantidad) values ('producto','otro','Cinta canela','Empaque',10) returning estado, aprobador_rol")).rows[0];
      expect(a).toEqual({ estado: "aprobada", aprobador_rol: null });
      expect((await q(alm, "insert into public.consumo_solicitudes (tipo, categoria, descripcion, motivo, cantidad) values ('producto','otro','Guantes','Uso diario',2) returning estado")).rows[0].estado).toBe("por_aprobar");
    });
  });
}
