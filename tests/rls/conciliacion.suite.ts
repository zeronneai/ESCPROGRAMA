import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { DATABASE_URL, as, failure, type Actor } from "./helpers";
import { createWorld, type World } from "./fixtures";

let w: World;
let aux: Actor;
let jefa: Actor;
let gerente: Actor;
const q = (actor: Actor, sql: string, params: unknown[] = []) => as(actor, (x) => x(sql, params));
async function persona(rol: string, nombre: string): Promise<Actor> {
  const id = randomUUID();
  await q("postgres", "insert into auth.users (id, email) values ($1, $2)", [id, `${id}@esc.test`]);
  await q("postgres", "insert into public.profiles (id, nombre, correo, rol, must_change_password) values ($1,$2,$3,$4,false)", [id, nombre, `${id}@esc.test`, rol]);
  return { id, role: "authenticated" };
}

export function conciliacionSuite() {
  describe.skipIf(!DATABASE_URL)("Conciliaciones bancarias", () => {
    beforeAll(async () => {
      w = await createWorld();
      aux = await persona("aux_finanzas", "Aux Conc");
      jefa = await persona("jefe_ventas", "Jefa Conc");
      gerente = await persona("gerente", "Gerente Conc");
    });

    it("finanzas sube abonos (sin repetir); el vendedor toma uno, marca pagada su factura o la deja apartada hasta subirla", async () => {
      const tag = randomUUID().slice(0, 6).toUpperCase();
      const estado = (abonos: unknown[]) => JSON.stringify({ banco: "BBVA", cuenta: "0152289" + tag.slice(0, 3), moneda: "MXN", desde: "2026-11-02", hasta: "2026-11-24", abonos });
      const a1 = { fecha: "2026-11-23", descripcion: `SPEI RECIBIDO F-${tag}1`, monto: 1160 };
      const a2 = { fecha: "2026-11-23", descripcion: `SPEI RECIBIDO F-${tag}2`, monto: 500 };
      expect(await failure(q(w.seller1, "select public.conciliacion_subir($1::jsonb)", [estado([a1])]))).toMatch(/Solo finanzas/);
      const r1 = (await q(aux, "select public.conciliacion_subir($1::jsonb) r", [estado([a1, a2])])).rows[0].r;
      expect(r1).toMatchObject({ nuevos: 2, repetidos: 0 });
      // Volver a subir el mismo estado (con uno nuevo) no repite
      const r2 = (await q(aux, "select public.conciliacion_subir($1::jsonb) r", [estado([a1, a2, { ...a2, descripcion: a2.descripcion + "X" }])])).rows[0].r;
      expect(r2).toMatchObject({ nuevos: 1, repetidos: 2 });
      // Formato nuevo de BBVA: sin numero de cuenta y con la descripcion recortada. Se compara por fecha y
      // monto en la ultima cuenta de ese banco: no repite los que ya estaban y agrega solo el nuevo.
      const r3 = (await q(aux, "select public.conciliacion_subir($1::jsonb) r", [JSON.stringify({ banco: "BBVA", cuenta: null, moneda: "MXN", abonos: [
        { fecha: "2026-11-23", descripcion: "0000001RECORTADO", monto: 1160 },
        { fecha: "2026-11-23", descripcion: "0000002RECORTADO", monto: 500 },
        { fecha: "2026-11-23", descripcion: "0000003RECORTADO", monto: 500 },
        { fecha: "2026-11-24", descripcion: "0000004NUEVO " + tag, monto: 777.77 },
      ] })])).rows[0].r;
      expect(r3).toMatchObject({ nuevos: 1, repetidos: 3, cuenta: "0152289" + tag.slice(0, 3) });
      expect((await q(w.seller1, "select count(*)::int n from public.notifications where user_id=$1 and tipo='conciliacion'", [w.ids.s1])).rows[0].n).toBeGreaterThanOrEqual(1);

      const m1 = (await q(w.seller1, "select id from public.conciliacion_movimientos where descripcion=$1", [a1.descripcion])).rows[0].id;
      const m2 = (await q(w.seller1, "select id from public.conciliacion_movimientos where descripcion=$1", [a2.descripcion])).rows[0].id;

      // Venta ya en la bitacora con su comision: al tomar el abono queda pagada con la fecha del abono
      const folio = `F-${tag}1`;
      const v = (await q(w.seller1, "insert into public.ventas (customer_id, monto, pago, factura, fecha) values ($1, 1160, 'contado', $2, '2026-11-20') returning id", [w.customerId, folio])).rows[0].id;
      const l = (await q(w.seller1, "insert into public.venta_lineas (venta_id, descripcion, cantidad) values ($1,'Guante',1) returning id", [v])).rows[0].id;
      // Sin comision no la deja tomar (la venta no se puede marcar pagada)
      expect(await failure(q(w.seller1, "select public.conciliacion_tomar($1, $2)", [m1, [folio]]))).toMatch(/COMISION_FALTA/);
      // Como abono parcial si (sin comision): se liga y la factura no queda pagada; el folio con espacio o guion igual se reconoce
      const tp = (await q(w.seller1, "select public.conciliacion_tomar($1, $2, null, null, $3) r", [m1, [folio.replace("-", " ")], [folio.replace("-", " ")]])).rows[0].r;
      expect(tp[0].estado).toBe("parcial");
      // El abono (con IVA) descuenta solo contra el total de la factura; un parcial no la deja pagada (max 99.99%)
      expect(Number((await q(w.seller1, "select porcentaje_cobrado::numeric p from public.ventas where id=$1", [v])).rows[0].p)).toBe(99.99);
      expect((await q("postgres", "select parcial, venta_id from public.conciliacion_facturas where movimiento_id=$1", [m1])).rows[0]).toMatchObject({ parcial: true, venta_id: v });
      await q(w.seller1, "select public.conciliacion_soltar($1)", [m1]);
      // Al soltarlo se regresa lo descontado
      expect(Number((await q(w.seller1, "select porcentaje_cobrado::numeric p from public.ventas where id=$1", [v])).rows[0].p)).toBe(0);
      await q(w.seller1, "select public.venta_comisiones($1, $2::jsonb)", [v, JSON.stringify([{ id: l, importe: 1000, comision_pct: 3 }])]);
      const t1 = (await q(w.seller1, "select public.conciliacion_tomar($1, $2) r", [m1, [folio.toLowerCase()]])).rows[0].r;
      expect(t1).toEqual([{ folio, estado: "pagada", tardio: false }]);
      const vv = (await q(w.seller1, "select porcentaje_cobrado::numeric p, fecha_cobro::text f from public.ventas where id=$1", [v])).rows[0];
      expect([Number(vv.p), vv.f]).toEqual([100, "2026-11-23"]);
      // Otro vendedor ya no lo puede tomar
      expect(await failure(q(w.seller2, "select public.conciliacion_tomar($1, $2)", [m1, ["X"]]))).toMatch(/ya lo tomo/);
      // El vendedor no lo puede soltar porque ya marco pagada; la jefa si
      expect(await failure(q(w.seller1, "select public.conciliacion_soltar($1)", [m1]))).toMatch(/pidele a la jefa/);
      // El comprador si lo suelta (estaba mal identificado): la factura vuelve a por cobrar; luego se vuelve a tomar
      await q(w.buyer1, "select public.conciliacion_soltar($1)", [m1]);
      expect((await q(w.seller1, "select porcentaje_cobrado::int p, fecha_cobro from public.ventas where id=$1", [v])).rows[0]).toEqual({ p: 0, fecha_cobro: null });
      expect((await q(w.seller1, "select public.conciliacion_tomar($1, $2) r", [m1, [folio]])).rows[0].r[0].estado).toBe("pagada");

      // Factura que todavia no sube: queda apartada; no esta en ventas (no sale en recepcion)
      const folio2 = `F-${tag}2`;
      expect((await q(w.seller1, "select public.conciliacion_tomar($1, $2) r", [m2, [folio2]])).rows[0].r).toEqual([{ folio: folio2, estado: "pendiente", tardio: false }]);
      // La suelta y la vuelve a tomar
      await q(w.seller1, "select public.conciliacion_soltar($1)", [m2]);
      await q(w.seller1, "select public.conciliacion_tomar($1, $2)", [m2, [folio2]]);
      // Sube la factura (con comision desde la factura): se liga y queda pagada con la fecha del abono
      const datos = JSON.stringify({ folio: folio2, uuid: randomUUID(), customer_id: w.customerId, pago: "contado", total: 500, moneda: "MXN", fecha: "2026-11-20",
        lineas: [{ clave: null, descripcion: "Bata", cantidad: 1, importe: 431, comision_pct: 2 }] });
      const rv = (await q(w.seller1, "select public.venta_desde_factura($1::jsonb) as r", [datos])).rows[0].r;
      const lig = (await q(w.seller1, "select public.conciliacion_ligar_venta($1) r", [rv.venta_id])).rows[0].r;
      expect(lig).toEqual([{ fecha: "2026-11-23", estado: "pagada" }]);
      expect(Number((await q(w.seller1, "select porcentaje_cobrado::numeric p from public.ventas where id=$1", [rv.venta_id])).rows[0].p)).toBe(100);

      // Finanzas o la jefa pueden soltar aunque ya este pagada
      await q(jefa, "select public.conciliacion_soltar($1)", [m1]);
      expect((await q(w.seller2, "select tomado_por from public.conciliacion_movimientos where id=$1", [m1])).rows[0].tomado_por).toBeNull();
      expect(await failure(q(aux, "select public.conciliacion_tomar($1, $2)", [m1, ["X"]]))).toMatch(/Solo los vendedores/);
    });

    it("la jefa avisa a que vendedor es un pago: le llega aviso, sale en la pantalla y se quita al identificarlo", async () => {
      const tag = randomUUID().slice(0, 6).toUpperCase();
      const est = JSON.stringify({ banco: "BBVA", cuenta: "0152266" + tag.slice(0, 3), moneda: "MXN", desde: "2026-11-02", hasta: "2026-11-24", abonos: [{ fecha: "2026-11-21", descripcion: `SPEI AVISO-${tag}`, monto: 999 }] });
      await q(aux, "select public.conciliacion_subir($1::jsonb)", [est]);
      const m = (await q(w.seller1, "select id from public.conciliacion_movimientos where descripcion=$1", [`SPEI AVISO-${tag}`])).rows[0].id;
      expect(await failure(q(w.seller2, "select public.conciliacion_asignar($1, $2)", [m, w.ids.s1]))).toMatch(/Solo la jefa/);
      await q(jefa, "select public.conciliacion_asignar($1, $2)", [m, w.ids.s1]);
      expect((await q(w.seller1, "select asignado_a from public.conciliacion_movimientos where id=$1", [m])).rows[0].asignado_a).toBe(w.ids.s1);
      expect((await q(w.seller1, "select count(*)::int n from public.notifications where user_id=$1 and ref_id=$2", [w.ids.s1, m])).rows[0].n).toBe(1);
      const anon = { id: randomUUID(), role: "anon" as const };
      const nombre = (await q("postgres", "select nombre from public.profiles where id=$1", [w.ids.s1])).rows[0].nombre;
      const pagos = () => q(anon, "select public.metas_pantalla_extra()->'pagos' p").then((r) => r.rows[0].p as { quien: string; n: number }[]);
      expect((await pagos()).find((x) => x.quien === nombre)?.n).toBeGreaterThanOrEqual(1);
      await q(w.seller1, "select public.conciliacion_tomar($1, $2)", [m, [`NOESTA-${tag}`]]);
      const antes = (await pagos()).find((x) => x.quien === nombre)?.n ?? 0;
      expect(await failure(q(jefa, "select public.conciliacion_asignar($1, $2)", [m, w.ids.s2]))).toMatch(/ya esta identificado/);
      expect(antes).toBe(0);
    });

    it("factura anterior a noviembre: solo folio y total; queda pagada con el abono y no cuenta en metas", async () => {
      const tag = randomUUID().slice(0, 6).toUpperCase();
      const est = JSON.stringify({ banco: "BBVA", cuenta: "0152277" + tag.slice(0, 3), moneda: "MXN", desde: "2026-11-02", hasta: "2026-11-24", abonos: [{ fecha: "2026-11-20", descripcion: `SPEI ANT-${tag}`, monto: 2320 }] });
      await q(aux, "select public.conciliacion_subir($1::jsonb)", [est]);
      const m = (await q(w.seller1, "select id from public.conciliacion_movimientos where descripcion=$1", [`SPEI ANT-${tag}`])).rows[0].id;
      expect(await failure(q(aux, "select public.venta_anterior_crear($1, $2)", [`A-${tag}`, 2320]))).toMatch(/Solo los vendedores/);
      expect(await failure(q(w.seller1, "select public.venta_anterior_crear($1, $2)", [`A-${tag}`, 0]))).toMatch(/total neto/);
      expect(await failure(q(w.seller1, "select public.venta_anterior_crear($1, $2, 'MXN', '2026-11-05')", [`A-${tag}`, 2320]))).toMatch(/antes de noviembre/);
      const id = (await q(w.seller1, "select public.venta_anterior_crear($1, $2, 'MXN', '2026-10-15') id", [`a-${tag}`, 2320])).rows[0].id;
      // No se duplica
      expect((await q(w.seller1, "select public.venta_anterior_crear($1, $2) id", [`A ${tag}`, 2320])).rows[0].id).toBe(id);
      const v = (await q(w.seller1, "select vendedor_id, fecha::text, monto::float, anterior from public.ventas where id=$1", [id])).rows[0];
      expect(v).toMatchObject({ vendedor_id: w.ids.s1, fecha: "2026-10-15", monto: 2320, anterior: true });
      const r = (await q(w.seller1, "select public.conciliacion_tomar($1, $2) r", [m, [`A-${tag}`]])).rows[0].r;
      expect(r[0].estado).toBe("pagada");
      expect((await q(w.seller1, "select porcentaje_cobrado::int p, fecha_cobro::text f from public.ventas where id=$1", [id])).rows[0]).toEqual({ p: 100, f: "2026-11-20" });
    });

    it("PDF de una factura anterior: se liga a la misma venta pagada (aunque el folio cambie) y las repetidas se unen", async () => {
      const tag = String(Date.now()).slice(-7);
      // Capturada a mano como 0<num> y pagada; el PDF dice F<num>.
      const id = (await q(w.seller1, "select public.venta_anterior_crear($1, $2, 'MXN', '2026-10-10') id", [`0${tag}`, 1160])).rows[0].id;
      await q("postgres", "update public.ventas set porcentaje_cobrado = 100, fecha_cobro = '2026-11-25' where id = $1", [id]);
      expect((await q(w.seller1, "select public.venta_anterior_buscar($1) r", [`F${tag}`])).rows[0].r).toMatchObject({ id, pagada: true });
      expect((await q(w.seller2, "select public.venta_anterior_buscar($1) r", [`F${tag}`])).rows[0].r).toBeNull();
      const datos = JSON.stringify({ folio: `F${tag}`, uuid: randomUUID(), customer_id: w.customerId, pago: "credito", dias_credito: 30, total: 1160, moneda: "MXN", fecha: "2026-10-08",
        pdf_path: `x/${tag}.pdf`, lineas: [{ clave: null, descripcion: "Bata", cantidad: 2, importe: 1000, comision_pct: 3 }] });
      const r = (await q(w.seller1, "select public.venta_desde_factura($1::jsonb) as r", [datos])).rows[0].r;
      expect(r).toMatchObject({ venta_id: id, ligada_anterior: true, salida_id: null });
      const v = (await q(w.seller1, "select factura, fecha::text, porcentaje_cobrado::int p, fecha_cobro::text fc, customer_id, factura_path, anterior from public.ventas where id=$1", [id])).rows[0];
      expect(v).toMatchObject({ factura: `F${tag}`, fecha: "2026-10-08", p: 100, fc: "2026-11-25", customer_id: w.customerId, factura_path: `x/${tag}.pdf`, anterior: true });
      expect((await q(w.seller1, "select count(*)::int n, max(comision_pct)::float c from public.venta_lineas where venta_id=$1", [id])).rows[0]).toEqual({ n: 1, c: 3 });
      // Ya ligada: subirla otra vez se rechaza (no se duplica).
      expect(await failure(q(w.seller1, "select public.venta_desde_factura($1::jsonb)", [datos.replace(/"uuid":"[^"]+"/, `"uuid":"${randomUUID()}"`)]))).toMatch(/ya esta en el portal|subir dos veces/);

      // Repetida de antes (PDF subido como otra venta con folio distinto): se une a la anterior.
      const t2 = String(Date.now() + 7).slice(-7);
      // Primero se subio el PDF (F...) y luego se capturo a mano sin la serie al identificar el pago.
      const f2 = (await q(w.seller1, "select public.venta_desde_factura($1::jsonb) as r", [JSON.stringify({ folio: `F${t2}`, uuid: randomUUID(), customer_id: w.customerId, pago: "contado", total: 580, moneda: "MXN", fecha: "2026-10-01",
        lineas: [{ clave: null, descripcion: "Cubrebocas", cantidad: 1, importe: 500, comision_pct: 2 }] })])).rows[0].r;
      expect(f2.ligada_anterior).toBe(false);
      const a2 = (await q(w.seller1, "select public.venta_anterior_crear($1, $2, 'MXN', '2026-10-01') id", [t2, 580])).rows[0].id;
      await q("postgres", "update public.ventas set porcentaje_cobrado = 100, fecha_cobro = '2026-11-26' where id = $1", [a2]);
      const unidas = (await q("postgres", "select * from public.ligar_facturas_anteriores()")).rows;
      expect(unidas).toEqual(expect.arrayContaining([expect.objectContaining({ folio_anterior: t2, folio_pdf: `F${t2}`, articulos: 1 })]));
      expect((await q("postgres", "select cancelada_at is not null c from public.ventas where id=$1", [f2.venta_id])).rows[0].c).toBe(true);
      expect((await q("postgres", "select factura, porcentaje_cobrado::int p, (select count(*)::int from public.venta_lineas where venta_id=v.id) n from public.ventas v where id=$1", [a2])).rows[0]).toEqual({ factura: `F${t2}`, p: 100, n: 1 });
      expect(await failure(q(w.seller1, "select * from public.ligar_facturas_anteriores()"))).toMatch(/permission|permiso/i);
    });

    it("factura subida sin comision: queda ligada y se marca pagada despues", async () => {
      const tag = randomUUID().slice(0, 6).toUpperCase();
      await q(aux, "select public.conciliacion_subir($1::jsonb)", [JSON.stringify({ banco: "Banregio", cuenta: "061022470" + tag.slice(0, 3), moneda: "MXN", abonos: [{ fecha: "2026-11-21", descripcion: `PAGO ${tag}`, monto: 300 }] })]);
      const m = (await q(w.seller1, "select id from public.conciliacion_movimientos where descripcion=$1", [`PAGO ${tag}`])).rows[0].id;
      await q(w.seller1, "select public.conciliacion_tomar($1, $2)", [m, [`G-${tag}`]]);
      const datos = JSON.stringify({ folio: `G-${tag}`, uuid: randomUUID(), customer_id: w.customerId, pago: "contado", total: 300, moneda: "MXN", fecha: "2026-11-20",
        lineas: [{ clave: null, descripcion: "Cofia", cantidad: 1, importe: 258 }] });
      const rv = (await q(w.seller1, "select public.venta_desde_factura($1::jsonb) as r", [datos])).rows[0].r;
      expect((await q(w.seller1, "select public.conciliacion_ligar_venta($1) r", [rv.venta_id])).rows[0].r).toEqual([{ fecha: "2026-11-21", estado: "falta_comision" }]);
      const fila = (await q(w.seller1, "select id from public.conciliacion_facturas where movimiento_id=$1", [m])).rows[0].id;
      const l = (await q(w.seller1, "select id from public.venta_lineas where venta_id=$1", [rv.venta_id])).rows[0].id;
      await q(w.seller1, "select public.venta_comisiones($1, $2::jsonb)", [rv.venta_id, JSON.stringify([{ id: l, importe: 258, comision_pct: 2 }])]);
      expect((await q(w.seller1, "select public.conciliacion_marcar_pagada($1) r", [fila])).rows[0].r).toBe("pagada");
    });
    it("a la gerente solo le llegan vacaciones, minutas y control de cambios", async () => {
      const g = (await q(gerente, "select auth.uid() id")).rows[0].id;
      const antes = Number((await q("postgres", "select count(*) n from public.notifications where user_id = $1", [g])).rows[0].n);
      await q("postgres", "select public.notify_user($1, 'guia_nueva', 'Guia', 'x', '/guias', null)", [g]);
      await q("postgres", "select public.notify_user($1, 'conciliacion', 'Pago', 'x', '/x', null)", [g]);
      await q("postgres", "select public.notify_user($1, 'rrhh', 'Vacaciones', 'x', '/rrhh/gerencia', null)", [g]);
      await q("postgres", "select public.notify_user($1, 'minuta_firmada', 'Minuta', 'x', '/minutas', null)", [g]);
      const tipos = (await q("postgres", "select tipo from public.notifications where user_id = $1 order by created_at desc limit 5", [g])).rows.map((r) => r.tipo);
      expect(Number((await q("postgres", "select count(*) n from public.notifications where user_id = $1", [g])).rows[0].n) - antes).toBe(2);
      expect(tipos.slice(0, 2).sort()).toEqual(["minuta_firmada", "rrhh"]);
      // A los demas les sigue llegando todo.
      await q("postgres", "select public.notify_user($1, 'guia_nueva', 'Guia', 'x', '/guias', null)", [w.ids.s1]);
    });

    it("la gerente ve todo el portal (solo lectura)", async () => {
      // Lo de compras y pagos, que antes solo veia el comprador (y el CEO).
      const tablas = (await q("postgres", "select count(*)::int n from pg_policies where policyname = 'gerente_ve_todo'")).rows[0].n;
      expect(tablas).toBeGreaterThan(100);
      await q("postgres", "insert into public.suppliers (nombre) values ('Proveedor solo ver') on conflict do nothing");
      expect((await q(gerente, "select count(*)::int n from public.suppliers where nombre = 'Proveedor solo ver'")).rows[0].n).toBe(1);
      expect((await q(w.seller1, "select count(*)::int n from public.audit_log")).rows[0].n).toBe(0);
      expect((await q(gerente, "select count(*)::int n from public.audit_log")).rows[0].n).toBeGreaterThan(0);
      await q(gerente, "select * from public.por_comprar() limit 1");
      // Solo ver: no puede cambiar nada de compras.
      expect(await failure(q(gerente, "update public.suppliers set nombre = 'X' where nombre = 'Proveedor solo ver' returning id").then((r) => { if (!r.rowCount) throw new Error("sin cambios"); }))).toMatch(/permission|sin cambios|politica|policy/i);
      expect(await failure(q(gerente, "insert into public.suppliers (nombre) values ('Otro')"))).toMatch(/permission|policy|row-level/i);
    });

    it("comisiones por quincena: cortes el 10 y el 25 a las 10 am; la gerente marca la quincena pagada y ya no se mueve", async () => {
      const cortes = (await q("postgres", `select public.corte_de('2026-12-10 09:59 America/Chihuahua')::text a, public.corte_de('2026-12-10 10:00 America/Chihuahua')::text b,
        public.corte_de('2026-12-25 09:00 America/Chihuahua')::text c, public.corte_de('2026-12-25 10:00 America/Chihuahua')::text d, public.corte_siguiente('2026-12-25')::text e`)).rows[0];
      expect(cortes).toEqual({ a: "2026-12-10", b: "2026-12-25", c: "2026-12-25", d: "2027-01-10", e: "2027-01-10" });
      const tag = randomUUID().slice(0, 6).toUpperCase();
      const v = (await q(w.seller1, "insert into public.ventas (customer_id, monto, pago, factura, fecha) values ($1, 1160, 'contado', $2, '2026-11-05') returning id", [w.customerId, `Q-${tag}`])).rows[0].id;
      const l = (await q(w.seller1, "insert into public.venta_lineas (venta_id, descripcion, cantidad) values ($1,'Guante',1) returning id", [v])).rows[0].id;
      await q(w.seller1, "select public.venta_comisiones($1, $2::jsonb)", [v, JSON.stringify([{ id: l, importe: 1000, comision_pct: 5 }])]);
      await q(w.seller1, "update public.ventas set porcentaje_cobrado = 100, fecha_cobro = public.local_today() where id = $1", [v]);
      const r = (await q(w.seller1, "select pagada_at is not null p, comision_corte = public.corte_de(now()) c from public.ventas where id=$1", [v])).rows[0];
      expect(r).toEqual({ p: true, c: true });
      // El vendedor no la puede mover ni marcar quincenas.
      expect(await failure(q(w.seller1, "update public.ventas set pagada_at = '2026-01-01', comision_corte = '2026-01-10' where id = $1", [v]))).toMatch(/permission denied/);
      expect((await q(w.seller1, "select comision_corte = public.corte_de(now()) c from public.ventas where id=$1", [v])).rows[0].c).toBe(true);
      expect(await failure(q(w.seller1, "select public.comision_corte_pagar('2026-11-25', true)"))).toMatch(/gerente/);
      expect(await failure(q(gerente, "select public.comision_corte_pagar('2099-12-10', true)"))).toMatch(/no se cierra/);
      // Quincena pagada: ya no se mueve aunque se identifique tarde despues.
      await q("postgres", "select set_config('esc.corte_manual','1',false)");
      await q("postgres", "update public.ventas set comision_corte = '2026-11-10' where id = $1", [v]);
      await q("postgres", "select set_config('esc.corte_manual','',false)");
      await q(gerente, "select public.comision_corte_pagar('2026-11-10', true)");
      await q("postgres", "update public.ventas set comision_descuento_pct = 10 where id = $1", [v]);
      expect((await q(w.seller1, "select comision_corte::text c from public.ventas where id=$1", [v])).rows[0].c).toBe("2026-11-10");
      expect((await q(w.seller1, "select count(*)::int n from public.comision_cortes where corte = '2026-11-10'")).rows[0].n).toBe(1);
      await q(gerente, "select public.comision_corte_pagar('2026-11-10', false)");
    });

    it("plazo de 7 dias: identificado tarde baja 10% la comision y se paga la siguiente quincena; la gerente identifica a nombre de otro", async () => {
      const tag = randomUUID().slice(0, 6).toUpperCase();
      await q(aux, "select public.conciliacion_subir($1::jsonb)", [JSON.stringify({ banco: "BBVA", cuenta: "015" + tag, moneda: "MXN", abonos: [
        { fecha: "2026-11-10", descripcion: `TARDE ${tag}`, monto: 1160 }, { fecha: "2026-11-10", descripcion: `SINUSR ${tag}`, monto: 700 }, { fecha: "2026-11-10", descripcion: `AJENO ${tag}`, monto: 900 }] })]);
      const id = async (d: string) => (await q(w.seller1, "select id from public.conciliacion_movimientos where descripcion=$1", [d])).rows[0].id;
      const mT = await id(`TARDE ${tag}`);
      const mS = await id(`SINUSR ${tag}`);
      const mA = await id(`AJENO ${tag}`);
      // Se subio hace 8 dias
      await q("postgres", "update public.conciliacion_movimientos set created_at = now() - interval '8 days' where id in ($1, $2)", [mT, mS]);
      const folio = `T-${tag}`;
      const v = (await q(w.seller1, "insert into public.ventas (customer_id, monto, pago, factura, fecha) values ($1, 1160, 'contado', $2, '2026-11-05') returning id", [w.customerId, folio])).rows[0].id;
      const l = (await q(w.seller1, "insert into public.venta_lineas (venta_id, descripcion, cantidad) values ($1,'Guante',1) returning id", [v])).rows[0].id;
      await q(w.seller1, "select public.venta_comisiones($1, $2::jsonb)", [v, JSON.stringify([{ id: l, importe: 1000, comision_pct: 5 }])]);
      const r = (await q(w.seller1, "select public.conciliacion_tomar($1, $2) r", [mT, [folio]])).rows[0].r;
      expect(r).toEqual([{ folio, estado: "pagada", tardio: true }]);
      const vv = (await q(w.seller1, "select comision_descuento_pct::numeric d, comision_quincena is not null q from public.ventas where id=$1", [v])).rows[0];
      expect([Number(vv.d), vv.q]).toEqual([10, true]);
      expect((await q("postgres", "select public.quincena_siguiente('2026-11-10')::text a, public.quincena_siguiente('2026-11-20')::text b")).rows[0]).toEqual({ a: "2026-11-16", b: "2026-12-01" });

      // La gerente identifica a nombre de alguien sin usuario
      expect(await failure(q(w.seller1, "select public.conciliacion_tomar($1, $2, null, 'Don Pepe')", [mS, ["X1"]]))).toMatch(/Solo la jefa de ventas, la gerente/);
      const r2 = (await q(gerente, "select public.conciliacion_tomar($1, $2, null, 'Don Pepe') r", [mS, ["X1"]])).rows[0].r;
      expect(r2).toEqual([{ folio: "X1", estado: "pendiente", tardio: true }]);
      expect((await q(gerente, "select tomado_para, vendedor_id from public.conciliacion_movimientos where id=$1", [mS])).rows[0]).toEqual({ tomado_para: "Don Pepe", vendedor_id: null });
      // ...y a nombre de un vendedor con usuario: si le falta la comision queda ligada
      const folio2 = `A-${tag}`;
      const v2 = (await q(w.seller2, "insert into public.ventas (customer_id, monto, pago, factura) values ($1, 900, 'contado', $2) returning id", [w.customerId, folio2])).rows[0].id;
      await q(w.seller2, "insert into public.venta_lineas (venta_id, descripcion, cantidad) values ($1,'Bata',1)", [v2]);
      const r3 = (await q(gerente, "select public.conciliacion_tomar($1, $2, $3) r", [mA, [folio2], w.ids.s2])).rows[0].r;
      expect(r3).toEqual([{ folio: folio2, estado: "falta_comision", tardio: false }]);
      expect((await q(w.seller2, "select count(*)::int n from public.notifications where user_id=$1 and ref_id=$2", [w.ids.s2, mA])).rows[0].n).toBe(1);
      await q(gerente, "select public.conciliacion_soltar($1)", [mA]);
    });

    it("pago identificado antes del portal: lo marca la direccion o el comprador con sus folios y nadie mas lo toca", async () => {
      const tag = randomUUID().slice(0, 6).toUpperCase();
      await q(aux, "select public.conciliacion_subir($1::jsonb)", [JSON.stringify({ banco: "BBVA", cuenta: "0159" + tag, moneda: "MXN", abonos: [{ fecha: "2026-11-19", descripcion: `PEGATRON ${tag}`, monto: 432832.84 }] })]);
      const m = (await q(jefa, "select id from public.conciliacion_movimientos where descripcion=$1", [`PEGATRON ${tag}`])).rows[0].id;
      const comprador = w.buyer1;
      expect(await failure(q(w.seller1, "select public.conciliacion_marcar_previo($1, $2)", [m, ["F1"]]))).toMatch(/Solo finanzas/);
      // Finanzas identifica pagos de facturas anteriores al portal: solo con folios; deshace solo lo suyo
      expect(await failure(q(aux, "select public.conciliacion_marcar_previo($1, $2, 'nota')", [m, []]))).toMatch(/folios/);
      await q(aux, "select public.conciliacion_marcar_previo($1, $2)", [m, ["F1"]]);
      expect((await q("postgres", "select previo from public.conciliacion_movimientos where id=$1", [m])).rows[0].previo).toBe(true);
      await q(aux, "select public.conciliacion_quitar_previo($1)", [m]);
      const n = (await q(comprador, "select public.conciliacion_marcar_previo($1, $2, 'Recibido en fisico', 'Alejandra Rangel') n", [m, ["f10815", " F10817 ", "F10815"]])).rows[0].n;
      expect(n).toBe(3);
      const mv = (await q("postgres", "select previo, tomado_por is not null t, tomado_para, (select count(*)::int from public.conciliacion_facturas where movimiento_id=$1) f from public.conciliacion_movimientos where id=$1", [m])).rows[0];
      expect(mv).toEqual({ previo: true, t: true, tomado_para: "Alejandra Rangel", f: 2 });
      // Nadie lo toma ni lo suelta (finanzas tampoco)
      expect(await failure(q(w.seller1, "select public.conciliacion_tomar($1, $2)", [m, ["X1"]]))).toMatch(/ya lo tomo|antes del portal/);
      expect(await failure(q(aux, "select public.conciliacion_soltar($1)", [m]))).toMatch(/antes del portal/);
      // Con facturas subidas al portal: quedan entregadas y recibidas; pagadas si tienen comision.
      await q(jefa, "select public.conciliacion_quitar_previo($1)", [m]);
      const fA = `F${tag}A`, fB = `F${tag}B`;
      const vA = (await q(w.seller1, "insert into public.ventas (customer_id, monto, pago, factura, fecha) values ($1, 1160, 'credito', $2, '2026-11-01') returning id", [w.customerId, fA])).rows[0].id;
      const lA = (await q(w.seller1, "insert into public.venta_lineas (venta_id, descripcion, cantidad) values ($1,'Guante',1) returning id", [vA])).rows[0].id;
      await q(w.seller1, "select public.venta_comisiones($1, $2::jsonb)", [vA, JSON.stringify([{ id: lA, importe: 1000, comision_pct: 3 }])]);
      const vB = (await q(w.seller1, "insert into public.ventas (customer_id, monto, pago, factura, fecha) values ($1, 500, 'credito', $2, '2026-11-01') returning id", [w.customerId, fB])).rows[0].id;
      await q(w.seller1, "insert into public.venta_lineas (venta_id, descripcion, cantidad) values ($1,'Bata',1)", [vB]);
      await q(jefa, "select public.conciliacion_marcar_previo($1, $2)", [m, [fA, fB, "F999999"]]);
      const est = (await q("postgres", "select v.id, v.porcentaje_cobrado::int p, v.fecha_cobro::text fc, r.estado from public.ventas v left join public.factura_recepcion r on r.venta_id = v.id where v.id in ($1,$2)", [vA, vB])).rows;
      expect(est.find((x) => x.id === vA)).toMatchObject({ p: 100, fc: "2026-11-19", estado: "recibida" });
      expect(est.find((x) => x.id === vB)).toMatchObject({ p: 0, estado: "recibida" });
      // Se puede deshacer (la recepcion se queda: control ISO)
      await q(jefa, "select public.conciliacion_quitar_previo($1)", [m]);
      expect((await q("postgres", "select previo, tomado_por from public.conciliacion_movimientos where id=$1", [m])).rows[0]).toEqual({ previo: false, tomado_por: null });
    });

    it("pasar a previo un pago que ya identifico un vendedor: conserva su nombre y sale de la bandeja de finanzas", async () => {
      const tag = randomUUID().slice(0, 6).toUpperCase();
      await q(aux, "select public.conciliacion_subir($1::jsonb)", [JSON.stringify({ banco: "BBVA", cuenta: "0164" + tag, moneda: "MXN", abonos: [{ fecha: "2026-11-18", descripcion: `SPEI ${tag}`, monto: 1160 }] })]);
      const m = (await q(jefa, "select id from public.conciliacion_movimientos where descripcion=$1", [`SPEI ${tag}`])).rows[0].id;
      const folio = `F${tag}C`;
      const v = (await q(w.seller1, "insert into public.ventas (customer_id, monto, pago, factura, fecha) values ($1, 1160, 'contado', $2, '2026-11-10') returning id", [w.customerId, folio])).rows[0].id;
      const l = (await q(w.seller1, "insert into public.venta_lineas (venta_id, descripcion, cantidad) values ($1,'Guante',1) returning id", [v])).rows[0].id;
      await q(w.seller1, "select public.venta_comisiones($1, $2::jsonb)", [v, JSON.stringify([{ id: l, importe: 1000, comision_pct: 3 }])]);
      await q(w.seller1, "select public.conciliacion_tomar($1, $2)", [m, [folio]]);
      // La entrega a finanzas (por revisar)
      await q(w.seller1, "select public.facturas_entregar($1::jsonb)", [JSON.stringify({ pagos: [{ fecha: "2026-11-18", monto: 1160, moneda: "MXN", forma: "transferencia", ventas: [v] }] })]);
      expect((await q("postgres", "select estado from public.factura_recepcion where venta_id=$1", [v])).rows[0].estado).toBe("por_revisar");
      await q("postgres", "select public.conciliacion_previo_conservar($1, 'limpieza', null)", [m]);
      const mv = (await q("postgres", "select previo, vendedor_id, tomado_por from public.conciliacion_movimientos where id=$1", [m])).rows[0];
      expect(mv).toEqual({ previo: true, vendedor_id: w.ids.s1, tomado_por: w.ids.s1 });
      expect((await q("postgres", "select estado from public.factura_recepcion where venta_id=$1", [v])).rows[0].estado).toBe("recibida");
    });

    it("abonos: factura anterior con abono, recepcion del abono, y convertir un pago total en abono", async () => {
      const tag = randomUUID().slice(0, 6).toUpperCase();
      const sube = async (monto: number, d: string) => {
        await q(aux, "select public.conciliacion_subir($1::jsonb)", [JSON.stringify({ banco: "BBVA", cuenta: "0170" + tag, moneda: "MXN", abonos: [{ fecha: "2026-11-20", descripcion: d, monto }] })]);
        return (await q(jefa, "select id from public.conciliacion_movimientos where descripcion=$1", [d])).rows[0].id as string;
      };
      // 1) Factura anterior de 10,000: abono de 4,000 marcado como abono desde el principio.
      const fA = `AB${tag}`;
      const m1 = await sube(4000, `AB1 ${tag}`);
      const vA = (await q(w.seller1, "select public.venta_anterior_crear($1, 10000, 'MXN', '2026-10-10') id", [fA])).rows[0].id;
      expect((await q(w.seller1, "select public.conciliacion_tomar($1, $2, null, null, $2) r", [m1, [fA]])).rows[0].r[0].estado).toBe("parcial");
      expect((await q("postgres", "select porcentaje_cobrado::float p from public.ventas where id=$1", [vA])).rows[0].p).toBe(40);
      // Finanzas lo ve: total, abonado y resta. El otro vendedor no.
      const a1 = (await q(aux, "select * from public.abonos_ver($1)", [w.ids.s1])).rows.filter((x) => x.venta_id === vA);
      expect(a1).toHaveLength(1);
      expect(a1[0]).toMatchObject({ folio: fA, estado: "por_recibir", anterior: true });
      expect([Number(a1[0].total), Number(a1[0].abono), Number(a1[0].abonado), Number(a1[0].resta)]).toEqual([10000, 4000, 4000, 6000]);
      expect((await q(w.seller2, "select * from public.abonos_ver()")).rows.filter((x) => x.venta_id === vA)).toHaveLength(0);
      expect((await q(w.seller1, "select * from public.abonos_ver()")).rows.filter((x) => x.venta_id === vA)).toHaveLength(1);
      // Solo finanzas o el comprador lo reciben.
      expect(await failure(q(w.seller1, "select public.abono_revisar($1, 'recibida')", [a1[0].id]))).toMatch(/Solo finanzas/);
      expect(await failure(q(aux, "select public.abono_revisar($1, 'rechazada')", [a1[0].id]))).toMatch(/por que/);
      await q(aux, "select public.abono_revisar($1, 'recibida')", [a1[0].id]);
      expect((await q(w.seller1, "select estado from public.abonos_ver() where id=$1", [a1[0].id])).rows[0].estado).toBe("recibida");
      await q(w.buyer1, "select public.abono_revisar($1, 'por_recibir')", [a1[0].id]);
      // Segundo abono de 2,500: lleva 6,500 y restan 3,500.
      const m2 = await sube(2500, `AB2 ${tag}`);
      await q(w.seller1, "select public.conciliacion_tomar($1, $2, null, null, $2)", [m2, [fA]]);
      const a2 = (await q(aux, "select abono::float, abonado::float, resta::float from public.abonos_ver($1) where venta_id=$2 order by abonado", [w.ids.s1, vA])).rows;
      expect(a2).toEqual([{ abono: 4000, abonado: 4000, resta: 6000 }, { abono: 2500, abonado: 6500, resta: 3500 }]);
      // Ultimo pago (sin palomear abono): queda pagada.
      const m3 = await sube(3500, `AB3 ${tag}`);
      expect((await q(w.seller1, "select public.conciliacion_tomar($1, $2) r", [m3, [fA]])).rows[0].r[0].estado).toBe("pagada");

      // 2) Se identifico como pago total (el vendedor puso 3,000 como total) y ya se entrego a finanzas: era un abono de una factura de 8,000.
      const fB = `AC${tag}`;
      const m4 = await sube(3000, `AB4 ${tag}`);
      const vB = (await q(w.seller1, "select public.venta_anterior_crear($1, 3000, 'MXN', '2026-10-12') id", [fB])).rows[0].id;
      await q(w.seller1, "select public.conciliacion_tomar($1, $2)", [m4, [fB]]);
      await q(w.seller1, "select public.facturas_entregar($1::jsonb)", [JSON.stringify({ pagos: [{ fecha: "2026-11-20", monto: 3000, moneda: "MXN", forma: "transferencia", ventas: [vB] }] })]);
      expect(await failure(q(w.seller2, "select public.venta_es_abono($1, 8000)", [vB]))).toMatch(/No autorizado/);
      // Sin corregir el total el pago la cubre toda: no es un abono.
      expect(await failure(q(aux, "select public.venta_es_abono($1)", [vB]))).toMatch(/cubren toda la factura/);
      expect((await q("postgres", "select porcentaje_cobrado::float p from public.ventas where id=$1", [vB])).rows[0].p).toBe(100);
      const r = (await q(aux, "select public.venta_es_abono($1, 8000) r", [vB])).rows[0].r;
      expect(r).toMatchObject({ pct: 37.5, total: 8000, resta: 5000 });
      const vb = (await q("postgres", "select porcentaje_cobrado::float p, fecha_cobro, monto::float m from public.ventas where id=$1", [vB])).rows[0];
      expect(vb).toEqual({ p: 37.5, fecha_cobro: null, m: 8000 });
      expect((await q("postgres", "select estado from public.factura_recepcion where venta_id=$1", [vB])).rows[0].estado).toBe("rechazada");
      const ab = (await q(aux, "select estado, abono::float, resta::float from public.abonos_ver($1) where venta_id=$2", [w.ids.s1, vB])).rows;
      expect(ab).toEqual([{ estado: "por_recibir", abono: 3000, resta: 5000 }]);
    });

    it("portal sencillo (Jose Ortiz): el comprador lo prende; identifica con solo el folio aunque falte la comision", async () => {
      const tag = randomUUID().slice(0, 6).toUpperCase();
      const jose = (await persona("vendedor", "José Ortiz " + tag)) as { id: string; role: "authenticated" };
      expect(await failure(q(jefa, "select public.perfil_portal_sencillo($1, true)", [jose.id]))).toMatch(/comprador/);
      await q(w.buyer1, "select public.perfil_portal_sencillo($1, true)", [jose.id]);
      expect((await q(jose, "select portal_sencillo from public.profiles where id=$1", [jose.id])).rows[0].portal_sencillo).toBe(true);
      const folio = `JO-${tag}`;
      const v = (await q("postgres", "insert into public.ventas (customer_id, monto, pago, factura, fecha, vendedor_id) values ($1, 2320, 'contado', $2, '2026-11-20', $3) returning id", [w.customerId, folio, jose.id])).rows[0].id;
      await q("postgres", "insert into public.venta_lineas (venta_id, descripcion, cantidad) values ($1,'Guante',1)", [v]);
      await q(aux, "select public.conciliacion_subir($1::jsonb)", [JSON.stringify({ banco: "BBVA", cuenta: "77" + tag, moneda: "MXN", abonos: [{ fecha: "2026-11-25", descripcion: "SPEI " + tag, monto: 2320 }] })]);
      const m = (await q(jose, "select id from public.conciliacion_movimientos where descripcion=$1", ["SPEI " + tag])).rows[0].id;
      await q(jefa, "select public.conciliacion_asignar($1, $2)", [m, jose.id]);
      const r = (await q(jose, "select public.conciliacion_tomar($1, $2) r", [m, [folio]])).rows[0].r;
      expect(r[0].estado).toBe("falta_comision");
      expect((await q("postgres", "select venta_id from public.conciliacion_facturas where movimiento_id=$1", [m])).rows[0].venta_id).toBe(v);
      await q(w.buyer1, "select public.perfil_portal_sencillo($1, false)", [jose.id]);
    });

    it("la jefa identifica a nombre de un vendedor con facturas de antes de noviembre, o las completa despues", async () => {
      const tag = randomUUID().slice(0, 6).toUpperCase();
      const est = JSON.stringify({ banco: "BBVA", cuenta: "0152233" + tag.slice(0, 3), moneda: "MXN", desde: "2026-11-02", hasta: "2026-11-24", abonos: [
        { fecha: "2026-11-19", descripcion: `SPEI JANT1-${tag}`, monto: 1160 }, { fecha: "2026-11-19", descripcion: `SPEI JANT2-${tag}`, monto: 580 }] });
      await q(aux, "select public.conciliacion_subir($1::jsonb)", [est]);
      const m1 = (await q(jefa, "select id from public.conciliacion_movimientos where descripcion=$1", [`SPEI JANT1-${tag}`])).rows[0].id;
      const m2 = (await q(jefa, "select id from public.conciliacion_movimientos where descripcion=$1", [`SPEI JANT2-${tag}`])).rows[0].id;
      // La jefa la registra en la bitacora del vendedor; otro vendedor no puede.
      expect(await failure(q(w.seller2, "select public.venta_anterior_crear($1, 1160, 'MXN', '2026-10-10', $2)", [`J1-${tag}`, w.ids.s1]))).toMatch(/No autorizado/);
      const v1 = (await q(jefa, "select public.venta_anterior_crear($1, 1160, 'MXN', '2026-10-10', $2) id", [`J1-${tag}`, w.ids.s1])).rows[0].id;
      const r = (await q(jefa, "select public.conciliacion_tomar($1, $2, $3) r", [m1, [`J1-${tag}`], w.ids.s1])).rows[0].r;
      expect(r[0].estado).toBe("pagada");
      expect((await q("postgres", "select vendedor_id, porcentaje_cobrado::int p, anterior from public.ventas where id=$1", [v1])).rows[0]).toEqual({ vendedor_id: w.ids.s1, p: 100, anterior: true });
      // Identificado sin decir que era anterior: queda "no esta en la bitacora" y luego se completa.
      await q(jefa, "select public.conciliacion_tomar($1, $2, $3)", [m2, [`J2-${tag}`], w.ids.s1]);
      const fila = (await q("postgres", "select id from public.conciliacion_facturas where movimiento_id=$1", [m2])).rows[0].id;
      expect(await failure(q(w.seller2, "select public.conciliacion_completar_anterior($1, 580, '2026-10-12')", [fila]))).toMatch(/No autorizado/);
      expect(await failure(q(jefa, "select public.conciliacion_completar_anterior($1, 580, '2026-11-12')", [fila]))).toMatch(/antes de noviembre/);
      expect((await q(w.seller1, "select public.conciliacion_completar_anterior($1, 580, '2026-10-12') e", [fila])).rows[0].e).toBe("pagada");
      const v2 = (await q("postgres", "select venta_id from public.conciliacion_facturas where id=$1", [fila])).rows[0].venta_id;
      expect((await q("postgres", "select vendedor_id, porcentaje_cobrado::int p, fecha_cobro::text f from public.ventas where id=$1", [v2])).rows[0]).toEqual({ vendedor_id: w.ids.s1, p: 100, f: "2026-11-19" });
      expect(await failure(q(jefa, "select public.conciliacion_completar_anterior($1, 580, '2026-10-12')", [fila]))).toMatch(/ya esta ligada/);
    });

    it("quien apoya a un vendedor sube, identifica y entrega sus facturas a su nombre", async () => {
      const tag = randomUUID().slice(0, 6).toUpperCase();
      const est = JSON.stringify({ banco: "BBVA", cuenta: "0152244" + tag.slice(0, 3), moneda: "MXN", desde: "2026-11-02", hasta: "2026-11-24", abonos: [
        { fecha: "2026-11-18", descripcion: `SPEI APOYO-${tag}`, monto: 2320 }] });
      await q(aux, "select public.conciliacion_subir($1::jsonb)", [est]);
      const mov = (await q(w.seller2, "select id from public.conciliacion_movimientos where descripcion=$1", [`SPEI APOYO-${tag}`])).rows[0].id;
      // Sin apoyo no puede nada a nombre de otro.
      expect(await failure(q(w.seller2, "select public.venta_anterior_crear($1, 2320, 'MXN', '2026-10-15', $2)", [`AP-${tag}`, w.ids.s1]))).toMatch(/No autorizado/);
      expect(await failure(q(w.seller2, "select public.apoyo_poner($1, $2)", [w.ids.s1, w.ids.s2]))).toMatch(/No autorizado/);
      await q(jefa, "select public.apoyo_poner($1, $2)", [w.ids.s1, w.ids.s2]);
      expect((await q(w.seller2, "select nombre from public.mis_apoyos()")).rows.length).toBe(1);
      const v = (await q(w.seller2, "select public.venta_anterior_crear($1, 2320, 'MXN', '2026-10-15', $2) id", [`AP-${tag}`, w.ids.s1])).rows[0].id;
      expect((await q("postgres", "select vendedor_id from public.ventas where id=$1", [v])).rows[0].vendedor_id).toBe(w.ids.s1);
      // Su propia bitacora no se mezcla: la venta no es visible para ella.
      expect((await q(w.seller2, "select count(*)::int n from public.ventas where id=$1", [v])).rows[0].n).toBe(0);
      const r = (await q(w.seller2, "select public.conciliacion_tomar($1, $2, $3) r", [mov, [`AP-${tag}`], w.ids.s1])).rows[0].r;
      expect(r[0].estado).toBe("pagada");
      expect((await q("postgres", "select vendedor_id, tomado_por from public.conciliacion_movimientos where id=$1", [mov])).rows[0]).toEqual({ vendedor_id: w.ids.s1, tomado_por: w.ids.s2 });
      const ent = (await q(w.seller2, "select public.facturas_entregar($1::jsonb) id", [JSON.stringify({ vendedor: w.ids.s1, pagos: [{ fecha: "2026-11-18", monto: 2320, moneda: "MXN", forma: "transferencia", ventas: [v] }] })])).rows[0].id;
      expect((await q("postgres", "select vendedor_id from public.factura_entregas where id=$1", [ent])).rows[0].vendedor_id).toBe(w.ids.s1);
      // Al quitar el apoyo ya no puede.
      await q(jefa, "select public.apoyo_poner($1, null)", [w.ids.s1]);
      expect(await failure(q(w.seller2, "select public.facturas_entregar($1::jsonb)", [JSON.stringify({ vendedor: w.ids.s1, pagos: [{ fecha: "2026-11-18", monto: 1, moneda: "MXN", forma: "transferencia", ventas: [v] }] })]))).toMatch(/No autorizado/);
    });
  });
}
