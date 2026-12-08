import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { DATABASE_URL, as, failure, type Actor } from "./helpers";
import { createWorld, type World } from "./fixtures";

let w: World;
const people: Record<string, { id: string; actor: Actor }> = {};
const q = (actor: Actor, sql: string, params: unknown[] = []) => as(actor, (x) => x(sql, params));
const A = (k: string) => people[k].actor;

async function person(key: string, rol: string) {
  const id = randomUUID();
  await q("postgres", "insert into auth.users (id, email) values ($1, $2)", [id, `${id}@esc.test`]);
  await q("postgres", "insert into public.profiles (id, nombre, correo, rol, must_change_password) values ($1,$2,$3,$4,false)", [id, `${key} ${id.slice(0, 4)}`, `${id}@esc.test`, rol]);
  people[key] = { id, actor: { id, role: "authenticated" } };
}
const notif = async (userId: string, tipo: string, ref: string) =>
  Number((await q("postgres", "select count(*) from public.notifications where user_id=$1 and tipo=$2 and ref_id=$3", [userId, tipo, ref])).rows[0].count);

const GUIA = "insert into public.guias (factura, destinatario, paqueteria, telefono, calle_numero, cp, ciudad, estado_geo, peso_kg) values ($1,'Foxconn','DHL','6561234567','Av. Uno 100','32000','Juarez','Chihuahua',3.5) returning id, numero, vendedor_id, estado";

export function operacionesSuite() {
  describe.skipIf(!DATABASE_URL)("Quejas, acciones correctivas, consumo interno y guias", () => {
    beforeAll(async () => {
      w = await createWorld();
      await person("iso", "coordinador_iso");
      await person("gerente", "gerente");
      await person("jefa", "jefe_ventas");
      await person("mkt", "marketplaces");
    });

    it("quejas: el vendedor y el ISO capturan; solo el ISO cambia estatus; otros vendedores no la ven", async () => {
      const r = await q(w.seller1, "insert into public.quejas (via_recepcion, cliente_nombre, descripcion) values ('telefono','Foxconn','Producto llego dañado') returning id, numero, vendedor_id, estado, responsable_nombre");
      const qid = r.rows[0].id;
      expect(r.rows[0]).toMatchObject({ vendedor_id: w.ids.s1, estado: "por_revisar" });
      expect(r.rows[0].numero).toMatch(/^QC-\d{4}-\d{4}$/);
      expect(await notif(people.iso.id, "queja_nueva", qid)).toBe(1);
      expect((await q(w.seller2, "select id from public.quejas where id=$1", [qid])).rowCount).toBe(0);
      for (const k of ["iso", "gerente", "jefa"]) expect((await q(A(k), "select id from public.quejas where id=$1", [qid])).rowCount).toBe(1);
      expect(await failure(q(w.seller1, "update public.quejas set estado='cerrada' where id=$1", [qid]))).toMatch(/coordinador ISO/);
      expect((await q(A("gerente"), "update public.quejas set descripcion='xxxxxx' where id=$1", [qid])).rowCount).toBe(0);
      await q(A("iso"), "select public.queja_dictaminar($1, true, null, null)", [qid]);
      await q(A("iso"), "update public.quejas set estado='en_analisis' where id=$1", [qid]);
      expect(await notif(w.ids.s1, "queja_estado", qid)).toBe(1);
      // Ya no esta abierta: el vendedor no la edita, pero si comenta.
      expect((await q(w.seller1, "update public.quejas set descripcion='otra cosa' where id=$1", [qid])).rowCount).toBe(0);
      await q(w.seller1, "insert into public.calidad_eventos (queja_id, tipo, nota) values ($1,'comentario','El cliente manda fotos')", [qid]);
      expect(await failure(q(A("gerente"), "insert into public.calidad_eventos (queja_id, tipo, nota) values ($1,'comentario','x')", [qid]))).toMatch(/row-level security/);
      const ev = await q(w.seller1, "select tipo, autor_nombre from public.calidad_eventos where queja_id=$1 order by created_at", [qid]);
      expect(ev.rows.map((e) => e.tipo)).toEqual(["alta", "dictamen", "estado", "comentario"]);
      expect(ev.rows[3].autor_nombre).toMatch(/Vend A/);
      expect(await failure(q(A("mkt"), "insert into public.quejas (via_recepcion, cliente_nombre, descripcion) values ('telefono','X','Algo paso')"))).toMatch(/row-level security/);
    });

    it("link de quejas: el cliente la manda sin cuenta, llega Por revisar y todo esta bloqueado hasta que el ISO dice que aplica", async () => {
      const anonA: Actor = { id: "", role: "anon" };
      const num = (await q(anonA, "select public.queja_link_crear('Lear Corp','Ana Ruiz','ana@lear.mx','OC 9911','Llegaron guantes rotos en 3 cajas') as n")).rows[0].n;
      expect(num).toMatch(/^QC-\d{4}-\d{4}$/);
      // Doble clic: mismo folio
      expect((await q(anonA, "select public.queja_link_crear('Lear Corp','Ana Ruiz','ana@lear.mx','OC 9911','Llegaron guantes rotos en 3 cajas') as n")).rows[0].n).toBe(num);
      expect(await failure(q(anonA, "select public.queja_link_crear('L','Ana','ana@lear.mx','','Algo paso con el pedido')"))).toMatch(/empresa/);
      expect(await failure(q(anonA, "select id from public.quejas"))).toMatch(/permission denied/);
      expect(await failure(q(anonA, "select public.queja_dictaminar(gen_random_uuid(), true, null, null)"))).toMatch(/permission denied/);
      const r = (await q("postgres", "select id, estado, origen, via_recepcion, created_by, responsable_nombre from public.quejas where numero=$1", [num])).rows[0];
      expect(r).toMatchObject({ estado: "por_revisar", origen: "link", via_recepcion: "link", created_by: null, responsable_nombre: "Link de quejas" });
      expect(await notif(people.iso.id, "queja_nueva", r.id)).toBe(1);
      expect((await q(A("iso"), "select id from public.quejas where id=$1", [r.id])).rowCount).toBe(1);
      // Bloqueado: estatus, comentarios y accion correctiva
      expect(await failure(q(A("iso"), "update public.quejas set estado='en_analisis' where id=$1", [r.id]))).toMatch(/Primero decide/);
      expect(await failure(q(A("iso"), "insert into public.calidad_eventos (queja_id, tipo, nota) values ($1,'comentario','x')", [r.id]))).toMatch(/row-level security/);
      expect(await failure(q(A("iso"), "insert into public.acciones_correctivas (solicitante, fuente, queja_id, descripcion) values ('ISO','queja_cliente',$1,'x')", [r.id]))).toMatch(/todavía no se marca/);
      // Solo el ISO dictamina; "no aplica" pide motivo
      expect(await failure(q(A("gerente"), "select public.queja_dictaminar($1, true, null, null)", [r.id]))).toMatch(/coordinador ISO/);
      expect(await failure(q(A("iso"), "select public.queja_dictaminar($1, false, '', null)", [r.id]))).toMatch(/por qué no aplica/);
      await q(A("iso"), "select public.queja_dictaminar($1, false, 'Es de otro proveedor', null)", [r.id]);
      expect((await q(A("iso"), "select estado, dictamen_nota from public.quejas where id=$1", [r.id])).rows[0]).toMatchObject({ estado: "no_aplica", dictamen_nota: "Es de otro proveedor" });
      expect(await failure(q(A("iso"), "update public.quejas set estado='abierta' where id=$1", [r.id]))).toMatch(/Primero decide/);
      // Se reconsidera: si aplica, con vendedor asignado
      await q(A("iso"), "select public.queja_dictaminar($1, true, 'Sí es nuestro lote', $2)", [r.id, w.ids.s1]);
      expect((await q(w.seller1, "select estado, vendedor_id from public.quejas where id=$1", [r.id])).rows[0]).toMatchObject({ estado: "abierta", vendedor_id: w.ids.s1 });
      expect(await notif(w.ids.s1, "queja_nueva", r.id)).toBe(1);
      expect(await failure(q(A("iso"), "select public.queja_dictaminar($1, false, 'x', null)", [r.id]))).toMatch(/ya se marcó/);
      await q(A("iso"), "insert into public.calidad_eventos (queja_id, tipo, nota) values ($1,'comentario','Se llamó a la clienta')", [r.id]);
      await q(A("iso"), "update public.quejas set estado='en_analisis' where id=$1", [r.id]);
      expect(await failure(q(A("iso"), "update public.quejas set estado='no_aplica' where id=$1", [r.id]))).toMatch(/botón No aplica/);
      expect(await failure(q(A("iso"), "update public.quejas set dictamen_nota='x' where id=$1", [r.id]))).toMatch(/permission denied/);
      // La que captura el ISO ya aplica
      expect((await q(A("iso"), "insert into public.quejas (via_recepcion, cliente_nombre, descripcion) values ('telefono','Bosch','Faltaron piezas') returning estado")).rows[0].estado).toBe("abierta");
    });

    it("pedidos Pegatron: la jefa sube la OC con articulo ESC; el comprador marca pedido; otros no ven", async () => {
      const po = "09" + Math.floor(Math.random() * 1e8);
      const datos = (x: object = {}) => JSON.stringify({ po_numero: po, fecha: "2026-11-12", moneda: "USD", lineas: [
        { item: "10", numero_parte: "48M0-01N9000", descripcion: "WIPER PAPER ROLL (PMX)", cantidad: 1257, unidad: "RL", entrega: "2026-11-30", articulo_esc: "Rollo wiper cuarto limpio" },
        { item: "20", descripcion: "GLOVE NITRILE M", cantidad: 500, unidad: "BX", articulo_esc: "Guante nitrilo talla M" },
      ], ...x });
      expect(await failure(q(w.seller1, "select public.pegatron_crear($1::jsonb)", [datos()]))).toMatch(/jefa de ventas/);
      expect(await failure(q(A("jefa"), "select public.pegatron_crear($1::jsonb)", [datos({ lineas: [{ descripcion: "X", cantidad: 1, articulo_esc: "" }] })]))).toMatch(/articulo ESC/);
      const id = (await q(A("jefa"), "select public.pegatron_crear($1::jsonb) as id", [datos()])).rows[0].id;
      expect(await failure(q(A("jefa"), "select public.pegatron_crear($1::jsonb)", [datos()]))).toMatch(/ya se subio/);
      // La factura trae la P/O (con o sin ceros): el comprador ve que ya se facturo
      const vid = (await q(w.seller1, "insert into public.ventas (customer_id, monto, moneda, pago, factura) values ($1, 175.16, 'USD', 'credito', 'FD2569') returning id", [w.customerId])).rows[0].id;
      await q(w.seller1, "select public.venta_orden_compra($1, $2)", [vid, "0" + po]);
      expect((await q(w.buyer1, "select * from public.pegatron_buscar_po($1)", [po])).rows[0].id).toBe(id);
      const fact = (await q(w.buyer1, "select * from public.pegatron_facturado() where oc_id=$1", [id])).rows;
      expect(fact.map((x) => x.factura)).toEqual(["FD2569"]);
      expect((await q(w.seller2, "select * from public.pegatron_facturado() where oc_id=$1", [id])).rowCount).toBe(0);
      expect(await notif(w.ids.b1, "pegatron_oc", id)).toBe(1);
      const ls = (await q(w.buyer1, "select id, articulo_esc, descripcion, cantidad from public.pegatron_oc_lineas where oc_id=$1 order by posicion", [id])).rows;
      expect(ls).toHaveLength(2);
      expect(Number(ls[0].cantidad)).toBe(1257);
      expect((await q(w.seller1, "select id from public.pegatron_oc where id=$1", [id])).rowCount).toBe(0);
      // La jefa corrige el articulo; el comprador marca pedido y ya no se puede cambiar
      await q(A("jefa"), "update public.pegatron_oc_lineas set articulo_esc='Rollo wiper 10m' where id=$1", [ls[0].id]);
      expect(await failure(q(A("jefa"), "select public.pegatron_pedido($1, true)", [ls[0].id]))).toMatch(/comprador/);
      await q(w.buyer1, "select public.pegatron_pedido($1, true)", [ls[0].id]);
      expect(await notif(people.jefa.id, "pegatron_pedido", id)).toBe(1);
      expect((await q(A("jefa"), "update public.pegatron_oc_lineas set articulo_esc='otro' where id=$1", [ls[0].id])).rowCount).toBe(0);
      expect((await q(A("jefa"), "select pedido_nombre from public.pegatron_oc_lineas where id=$1", [ls[0].id])).rows[0].pedido_nombre).toBeTruthy();
      // Hay en inventario: se resuelve sin pedirlo; ya lo pedi lo regresa a pedido
      expect(await failure(q(A("jefa"), "select public.pegatron_inventario($1, true)", [ls[1].id]))).toMatch(/comprador/);
      // Con cantidad: si no alcanza se queda por pedir lo que falta; si alcanza queda surtido
      const cant = Number((await q(w.buyer1, "select cantidad from public.pegatron_oc_lineas where id=$1", [ls[1].id])).rows[0].cantidad);
      await q(w.buyer1, "select public.pegatron_inventario($1, true, $2)", [ls[1].id, cant - 1]);
      expect((await q(w.buyer1, "select de_inventario, pedido_at is not null as resuelto, inventario_cantidad::float c from public.pegatron_oc_lineas where id=$1", [ls[1].id])).rows[0]).toEqual({ de_inventario: false, resuelto: false, c: cant - 1 });
      expect(await failure(q(w.buyer1, "select public.pegatron_inventario($1, true, 0)", [ls[1].id]))).toMatch(/cuantos hay/);
      // Hay 10 veces mas de lo que pide: se surte lo de la orden y queda guardado cuantos hay
      await q(w.buyer1, "select public.pegatron_inventario($1, true, $2, $3)", [ls[1].id, cant, cant * 10]);
      expect((await q(w.buyer1, "select de_inventario, pedido_at is not null as resuelto, inventario_cantidad::float s, inventario_contado::float c from public.pegatron_oc_lineas where id=$1", [ls[1].id])).rows[0]).toEqual({ de_inventario: true, resuelto: true, s: cant, c: cant * 10 });
      await q(w.buyer1, "select public.pegatron_pedido($1, true)", [ls[1].id]);
      expect((await q(w.buyer1, "select de_inventario from public.pegatron_oc_lineas where id=$1", [ls[1].id])).rows[0].de_inventario).toBe(false);
      // Ligar el numero de parte con nuestros codigos: jefa o comprador; el vendedor no
      expect(await failure(q(w.seller1, "select public.pegatron_parte_guardar('ZZ-1', array['ESC-X'])"))).toMatch(/jefa de ventas o el comprador/);
      await q(A("jefa"), "select public.pegatron_parte_guardar('zz - 1', array['esc-x', 'ESC-Y'])");
      expect((await q(w.buyer1, "select claves from public.pegatron_partes where parte='ZZ1'")).rows[0].claves.sort()).toEqual(["ESC-X", "ESC-Y"]);
      // Inventario al momento: jefa y comprador si; vendedor no
      expect((await q(A("jefa"), "select count(*)::int n from public.inventario_actual(array['ESC-X'])")).rows[0].n).toBe(1);
      expect(await failure(q(w.seller1, "select * from public.inventario_actual(array['ESC-X'])"))).toMatch(/Sin permiso/);
      // Corregir el inventario a mano: queda lo contado; borrar el conteo vuelve al kardex
      expect(await failure(q(w.seller1, "select public.inventario_conteo_guardar('ESC-X', 5)"))).toMatch(/comprador o la jefa/);
      await q(w.buyer1, "select public.inventario_conteo_guardar('esc-x', 25)");
      expect((await q(A("jefa"), "select existencia::float e, contado_por from public.inventario_actual(array['ESC-X'])")).rows[0].e).toBe(25);
      await q(w.buyer1, "select public.inventario_conteo_guardar('ESC-X', null)");
      expect((await q(A("jefa"), "select existencia::float e from public.inventario_actual(array['ESC-X'])")).rows[0].e).toBe(0);
      // Ya lo pedi con cantidad: queda pendiente de recibir y suma al inventario hasta que llega
      await q(w.buyer1, "select public.pegatron_pedido($1, false)", [ls[1].id]);
      expect(await failure(q(A("jefa"), "select public.pegatron_compra_crear($1, $2::jsonb, 'Trapo')", [[ls[1].id], JSON.stringify([{ clave: "ESC-X", cantidad: 30 }])]))).toMatch(/comprador/);
      expect(await failure(q(w.buyer1, "select public.pegatron_compra_crear($1, $2::jsonb, 'Trapo')", [[ls[1].id], JSON.stringify([{ clave: "ESC-X", cantidad: 0 }])]))).toMatch(/cuantos pediste/);
      await q(w.buyer1, "select public.pegatron_compra_crear($1, $2::jsonb, 'Trapo')", [[ls[1].id], JSON.stringify([{ clave: "esc-x", cantidad: 30 }])]);
      expect((await q(w.buyer1, "select pedido_at is not null as p from public.pegatron_oc_lineas where id=$1", [ls[1].id])).rows[0].p).toBe(true);
      const cid = (await q(A("jefa"), "select id from public.pegatron_compras where clave='ESC-X' and recibido_at is null")).rows[0].id;
      const inv = async () => Number((await q(A("jefa"), "select existencia::float e from public.inventario_actual(array['ESC-X'])")).rows[0].e);
      // (se cuenta a mano para no depender del corte de otras pruebas)
      await q(w.buyer1, "select public.inventario_conteo_guardar('ESC-X', 5)");
      expect(await inv()).toBe(5);
      await q(w.buyer1, "select public.pegatron_compra_recibir($1, 28)", [cid]);
      expect(await inv()).toBe(33);
      await q(w.buyer1, "select public.pegatron_compra_recibir($1, null, 'deshacer')", [cid]);
      expect(await inv()).toBe(5);
      // 0137: cancelar la compra regresa el renglon a "Por pedir" (si no queda otra compra viva).
      await q(w.buyer1, "select public.pegatron_compra_recibir($1, null, 'cancelar')", [cid]);
      expect((await q(w.buyer1, "select pedido_at is null as por_pedir from public.pegatron_oc_lineas where id=$1", [ls[1].id])).rows[0].por_pedir).toBe(true);
      await q(w.buyer1, "select public.inventario_conteo_guardar('ESC-X', null)");
    });

    it("pedidos Pegatron: ligar los codigos en automatico por el nombre del catalogo", async () => {
      const t = String(Date.now()).slice(-6);
      const art = (clave: string, nombre: string, estatus = "activo") => q("postgres", "insert into public.articulos (clave, nombre, estatus) values ($1, $2, $3) on conflict do nothing", [clave, nombre, estatus]);
      await art(`ESC-TB${t}-2XL`, `Bata Test ${t}, color Amarilla, talla 2-XL, pieza, TB${t}-2XL`);
      await art(`460E-A${t}`, `Bata Test ${t}, color Amarilla, talla 2-XL, pieza, TB${t}-2XL`, "baja");
      await art(`ESC-TB${t}-M`, `Bata Test ${t}, talla M, piez, TB${t}-M`);
      await art(`460E-B${t}`, `Bata Test ${t}, talla M, pieza, TB${t}-M`, "baja");
      await art(`ESC-TC${t}-4XL`, `Bata Otra ${t}, talla 4-XL, pieza, TC${t}-4XL`);
      await art(`460E-C${t}`, `Bata Otra ${t}, talla 4-XL, pieza, TC${t}`, "baja");
      expect(await failure(q(w.seller1, "select * from public.pegatron_auto_ligar($1)", [[`460E-A${t}`]]))).toMatch(/jefa de ventas o el comprador/);
      const r = (await q(w.buyer1, "select * from public.pegatron_auto_ligar($1)", [[`460E-A${t}`, `460e-b${t}`, `460E-C${t}`, `460E-Z${t}`]])).rows;
      const de = (p: string) => r.find((x) => x.parte === p);
      expect(de(`460EA${t}`)).toMatchObject({ clave: `ESC-TB${t}-2XL`, como: "mismo nombre" });
      expect(de(`460EB${t}`)).toMatchObject({ clave: `ESC-TB${t}-M`, como: "código del modelo" });
      expect(de(`460EC${t}`)).toMatchObject({ clave: `ESC-TC${t}-4XL`, como: "mismo artículo" });
      expect(de(`460EZ${t}`)).toMatchObject({ clave: null, como: "No está en el catálogo" });
      expect((await q(w.buyer1, "select claves from public.pegatron_partes where parte=$1", [`460EA${t}`])).rows[0].claves).toEqual([`ESC-TB${t}-2XL`]);
      // Ya ligado: no se vuelve a tocar.
      expect((await q(w.buyer1, "select * from public.pegatron_auto_ligar($1)", [[`460E-A${t}`]])).rowCount).toBe(0);
      await q("postgres", "delete from public.articulos where clave like $1 or clave like $2", [`%${t}%`, `ESC-T_${t}%`]);
      await q("postgres", "delete from public.pegatron_partes where parte like $1", [`%${t}`]);
    });

    it("pedidos Pegatron: seccion de linea o sobrepedido; solo la jefa la cambia", async () => {
      const po = "07" + Math.floor(Math.random() * 1e8);
      const datos = (x: object = {}) => JSON.stringify({ po_numero: po, lineas: [{ descripcion: "TAPE", cantidad: 10, unidad: "RL", articulo_esc: "ESC-TMCP1-00575 · Cinta" }], ...x });
      expect(await failure(q(A("jefa"), "select public.pegatron_crear($1::jsonb)", [datos({ tipo: "otro" })]))).toMatch(/linea o sobrepedido/);
      const id = (await q(A("jefa"), "select public.pegatron_crear($1::jsonb) as id", [datos({ tipo: "sobrepedido" })])).rows[0].id;
      expect((await q(w.buyer1, "select tipo from public.pegatron_oc where id=$1", [id])).rows[0].tipo).toBe("sobrepedido");
      expect((await q("postgres", "select titulo from public.notifications where tipo='pegatron_oc' and ref_id=$1 limit 1", [id])).rows[0].titulo).toMatch(/sobrepedido/);
      expect(await failure(q(w.buyer1, "select public.pegatron_tipo($1,'linea')", [id]))).toMatch(/jefa de ventas/);
      await q(A("jefa"), "select public.pegatron_tipo($1,'linea')", [id]);
      expect((await q(w.buyer1, "select tipo from public.pegatron_oc where id=$1", [id])).rows[0].tipo).toBe("linea");
      // Sin tipo queda de linea
      const id2 = (await q(A("jefa"), "select public.pegatron_crear($1::jsonb) as id", [JSON.stringify({ po_numero: po + "B", lineas: [{ descripcion: "X", cantidad: 1, articulo_esc: "Algo local" }] })])).rows[0].id;
      expect((await q(w.buyer1, "select tipo from public.pegatron_oc where id=$1", [id2])).rows[0].tipo).toBe("linea");
    });

    it("catalogo: cada quien marca visto; los comentarios los ve el comprador", async () => {
      await q(w.seller1, "insert into public.catalogo_vistos (version) values ('t1')");
      expect((await q(w.seller1, "select count(*)::int as n from public.catalogo_vistos where version='t1'")).rows[0].n).toBe(1);
      const c = (await q(w.seller1, "insert into public.catalogo_comentarios (version, texto) values ('t1', 'Falta la talla XL en guantes') returning id, autor_nombre")).rows[0];
      expect(c.autor_nombre).toMatch(/Vend/);
      expect(await notif(w.ids.b1, "catalogo_comentario", c.id)).toBe(1);
      expect((await q(w.buyer1, "select id from public.catalogo_comentarios where id=$1", [c.id])).rowCount).toBe(1);
      expect((await q(w.seller2, "select id from public.catalogo_comentarios where id=$1", [c.id])).rowCount).toBe(0);
    });

    it("firma de correo: cada quien guarda la suya; anonimo no", async () => {
      await q(w.seller1, "select public.guardar_mi_firma($1::jsonb)", [JSON.stringify({ nombre: "Vend A", telefono: "656 000 0000" })]);
      const r = (await q(w.seller1, "select firma->>'nombre' as n, firma_at is not null as f from public.profiles where id=$1", [w.ids.s1])).rows[0];
      expect(r).toMatchObject({ n: "Vend A", f: true });
      expect((await q(w.seller1, "select firma from public.profiles where id=$1", [w.ids.s2])).rows[0]?.firma ?? null).toBeNull();
      expect(await failure(q(w.seller1, "select public.guardar_mi_firma('[1]'::jsonb)"))).toMatch(/inválida/);
      expect(await failure(q(w.seller1, "update public.profiles set firma_at=now() where id=$1", [w.ids.s2]))).toMatch(/permission denied|row-level/);
      await q(w.seller2, "select public.posponer_mi_firma()");
      expect((await q("postgres", "select firma_pospuesta_at is not null as p from public.profiles where id=$1", [w.ids.s2])).rows[0].p).toBe(true);
      expect(await failure(q({ id: "", role: "anon" }, "select public.guardar_mi_firma('{}'::jsonb)"))).toMatch(/permission denied/);
    });

    it("acciones correctivas: solo el ISO crea; el vendedor de la queja la ve y le llega aviso", async () => {
      const qid = (await q(w.seller1, "insert into public.quejas (via_recepcion, cliente_nombre, descripcion) values ('correo','Lear','Cantidad incompleta') returning id")).rows[0].id;
      expect(await failure(q(w.seller1, "insert into public.acciones_correctivas (solicitante, fuente, descripcion) values ('Vend','queja_cliente','Faltante')"))).toMatch(/row-level security/);
      expect(await failure(q(A("iso"), "insert into public.acciones_correctivas (solicitante, fuente, queja_id, descripcion) values ('Coord ISO','queja_cliente',$1,'Faltante')", [qid]))).toMatch(/todavía no se marca/);
      await q(A("iso"), "select public.queja_dictaminar($1, true, null, null)", [qid]);
      const sac = (await q(A("iso"), "insert into public.acciones_correctivas (solicitante, fuente, queja_id, descripcion) values ('Coord ISO','queja_cliente',$1,'Faltante en embarque') returning id, numero", [qid])).rows[0];
      expect(sac.numero).toMatch(/^SAC-\d{2,}$/);
      expect((await q(w.seller1, "select estado from public.quejas where id=$1", [qid])).rows[0].estado).toBe("con_sac");
      expect(await notif(w.ids.s1, "sac_nueva", sac.id)).toBe(1);
      expect((await q(w.seller1, "select id from public.acciones_correctivas where id=$1", [sac.id])).rowCount).toBe(1);
      expect((await q(w.seller2, "select id from public.acciones_correctivas where id=$1", [sac.id])).rowCount).toBe(0);
      expect((await q(w.seller1, "update public.acciones_correctivas set causa_raiz='x' where id=$1", [sac.id])).rowCount).toBe(0);
      await q(A("iso"), "update public.acciones_correctivas set estado='cerrada', cumple_objetivo=true where id=$1", [sac.id]);
      expect((await q(w.seller1, "select fecha_cierre is not null as c from public.acciones_correctivas where id=$1", [sac.id])).rows[0].c).toBe(true);
      expect(await failure(q("postgres", "delete from public.acciones_correctivas where id=$1", [sac.id]))).toMatch(/inmutable/);
    });

    it("consumo interno: la jefa aprueba y solo entonces el comprador lo ve y marca avance", async () => {
      const c = (await q(w.seller1, "insert into public.consumo_solicitudes (tipo, categoria, descripcion, cantidad, unidad, motivo) values ('producto','papeleria','Hojas carta',2,'paquete','Se acabaron') returning id, estado, numero")).rows[0];
      expect(c).toMatchObject({ estado: "por_aprobar" });
      expect(await notif(people.jefa.id, "consumo_por_aprobar", c.id)).toBe(1);
      expect((await q(w.buyer1, "select id from public.consumo_solicitudes where id=$1", [c.id])).rowCount).toBe(0);
      await q(w.seller1, "update public.consumo_solicitudes set cantidad=3 where id=$1", [c.id]);
      expect(await failure(q(w.seller1, "select public.consumo_aprobar($1,true)", [c.id]))).toMatch(/permiso/i);
      expect(await failure(q(w.buyer1, "select public.consumo_avance($1,'en_proceso')", [c.id]))).toMatch(/no esta aprobada/);
      expect(await failure(q(w.seller1, "update public.consumo_solicitudes set estado='aprobada' where id=$1", [c.id]))).toMatch(/permission denied|botones/);
      await q(A("jefa"), "select public.consumo_aprobar($1,true,'Ok')", [c.id]);
      expect((await q(w.buyer1, "select estado from public.consumo_solicitudes where id=$1", [c.id])).rows[0].estado).toBe("aprobada");
      expect(await notif(w.ids.b1, "consumo_aprobado", c.id)).toBe(1);
      expect((await q(w.seller1, "update public.consumo_solicitudes set cantidad=9 where id=$1", [c.id])).rowCount).toBe(0);
      await q(w.buyer1, "select public.consumo_avance($1,'en_proceso','2026-11-05','Pedido a Office Depot')", [c.id]);
      await q(w.buyer1, "select public.consumo_avance($1,'completada')", [c.id]);
      const ev = await q(w.seller1, "select tipo from public.consumo_eventos where solicitud_id=$1 order by created_at", [c.id]);
      expect(ev.rows.map((e) => e.tipo)).toEqual(["alta", "aprobada", "en_proceso", "completada"]);
      expect(await notif(w.ids.s1, "consumo_completada", c.id)).toBe(1);
      // Rechazada: el comprador nunca la ve; la de la jefa se aprueba sola.
      const r = (await q(w.seller1, "insert into public.consumo_solicitudes (tipo, categoria, descripcion, cantidad, motivo) values ('servicio','vehiculo','Afinacion Nissan',1,'Ya toca servicio') returning id")).rows[0].id;
      expect(await failure(q(A("jefa"), "select public.consumo_aprobar($1,false)", [r]))).toMatch(/motivo/);
      await q(A("jefa"), "select public.consumo_aprobar($1,false,'El mes que entra')", [r]);
      expect((await q(w.buyer1, "select id from public.consumo_solicitudes where id=$1", [r])).rowCount).toBe(0);
      // Lo que pide la jefa (y almacen, finanzas...) lo aprueba la gerente, no la jefa.
      const own = (await q(A("jefa"), "insert into public.consumo_solicitudes (tipo, categoria, descripcion, cantidad, motivo) values ('producto','limpieza','Cloro',3,'Limpieza oficina') returning id, estado, aprobador_rol")).rows[0];
      expect(own).toMatchObject({ estado: "por_aprobar", aprobador_rol: "gerente" });
      expect(await notif(people.gerente.id, "consumo_por_aprobar", own.id)).toBe(1);
      expect(await failure(q(A("jefa"), "select public.consumo_aprobar($1,true)", [own.id]))).toMatch(/gerente/);
      await q(A("gerente"), "select public.consumo_aprobar($1,true,'Ok')", [own.id]);
      const ger = (await q(A("gerente"), "insert into public.consumo_solicitudes (tipo, categoria, descripcion, cantidad, motivo) values ('producto','limpieza','Jabon',1,'Limpieza oficina') returning estado")).rows[0];
      expect(ger.estado).toBe("aprobada");
      expect(await failure(q(w.buyer1, "insert into public.consumo_solicitudes (tipo, categoria, descripcion, cantidad, motivo) values ('producto','limpieza','Cloro',3,'Limpieza')"))).toMatch(/row-level security/);
    });

    it("guias: compras tambien pide su guia, la corrige y la recibe; otros puestos no piden", async () => {
      const g = (await q(w.buyer1, GUIA, ["Muestra proveedor"])).rows[0];
      expect(g.vendedor_id).toBe(w.ids.b1);
      expect((await q(w.seller1, "select id from public.guias where id=$1", [g.id])).rowCount).toBe(0);
      expect(await notif(people.mkt.id, "guia_nueva", g.id)).toBe(1);
      await q(A("mkt"), "select public.guia_mover($1,'requiere_datos','Falta el telefono de quien recibe')", [g.id]);
      expect(await notif(w.ids.b1, "guia_requiere_datos", g.id)).toBe(1);
      await q(w.buyer1, "update public.guias set telefono='6561112233' where id=$1", [g.id]);
      expect((await q(w.buyer1, "select estado from public.guias where id=$1", [g.id])).rows[0].estado).toBe("solicitada");
      await q(A("mkt"), "select public.guia_archivo_agregar($1,$2,'guia.pdf','999888',null)", [g.id, `${g.id}/guia.pdf`]);
      expect(await notif(w.ids.b1, "guia_lista", g.id)).toBe(1);
      expect(await failure(q(A("iso"), GUIA, ["F-X"]))).toMatch(/row-level security/);
    });

    it("el vendedor marca si es recoleccion u ocurre y Marketplaces lo ve en el aviso", async () => {
      const OC = "insert into public.guias (entrega_modo, factura, destinatario, paqueteria, telefono, calle_numero, cp, ciudad, estado_geo, peso_kg) values ($1,'F-OC','Foxconn','DHL','6561234567','Av. Uno 100','32000','Juarez','Chihuahua',2) returning id";
      expect(await failure(q(w.seller1, OC, ["domicilio"]))).toMatch(/guias_entrega_modo_check/);
      const g = (await q(w.seller1, OC, ["ocurre"])).rows[0];
      expect((await q("postgres", "select titulo from public.notifications where user_id=$1 and tipo='guia_nueva' and ref_id=$2", [people.mkt.id, g.id])).rows[0].titulo).toMatch(/^Guia OCURRE · F-OC/);
      expect((await q(A("mkt"), "select entrega_modo from public.guias where id=$1", [g.id])).rows[0].entrega_modo).toBe("ocurre");
      await q(w.seller1, "update public.guias set entrega_modo='recoleccion' where id=$1", [g.id]);
      expect((await q(w.seller1, "select entrega_modo from public.guias where id=$1", [g.id])).rows[0].entrega_modo).toBe("recoleccion");
    });

    it("guias de recoleccion: compras sube la OC; la guia va del proveedor a ESC", async () => {
      const RECO = "insert into public.guias (sentido, recoleccion_modo, recoleccion_fecha, factura, destinatario, paqueteria, paqueteria_otra, telefono, calle_numero, cp, ciudad, estado_geo, peso_kg, origen_nombre, origen_telefono, origen_calle_numero, origen_cp, origen_ciudad, origen_estado_geo) values ('recoleccion','proveedor_lleva','2026-11-20','700','ESC REPRESENTACIONES','Otra','Aeroflash','6144100000','Heroico Colegio Militar 5910-C','31105','Chihuahua','Chihuahua',20,$1,'5555555555','Miguel Allende 37-A','53228','Naucalpan','Estado de Mexico') returning id";
      expect(await failure(q(w.buyer1, RECO, [null]))).toMatch(/guias_recoleccion_origen/);
      const g = (await q(w.buyer1, RECO, ["CARNIPROTEK S.A DE C.V"])).rows[0];
      expect((await q("postgres", "select titulo from public.notifications where user_id=$1 and tipo='guia_nueva' and ref_id=$2", [people.mkt.id, g.id])).rows[0].titulo).toMatch(/Proveedor lo lleva 20\/11 OC 700 · CARNIPROTEK/);
      // La OC: solo quien pidio la guia, en la carpeta de la guia.
      expect(await failure(q(w.buyer2, "insert into storage.objects (bucket_id, name) values ('guias', $1)", [`${g.id}/oc-1-oc.pdf`]))).toMatch(/row-level security/);
      await q(w.buyer1, "insert into storage.objects (bucket_id, name) values ('guias', $1)", [`${g.id}/oc-1-oc.pdf`]);
      expect(await failure(q(w.buyer1, "select public.guia_oc($1, $2, 'oc.pdf')", [g.id, `${g.id}/guia.pdf`]))).toMatch(/invalido/);
      expect(await failure(q(w.buyer2, "select public.guia_oc($1, $2, 'oc.pdf')", [g.id, `${g.id}/oc-1-oc.pdf`]))).toMatch(/No autorizado/);
      await q(w.buyer1, "select public.guia_oc($1, $2, 'OC 700.pdf')", [g.id, `${g.id}/oc-1-oc.pdf`]);
      expect((await q(A("mkt"), "select oc_nombre, origen_nombre from public.guias where id=$1", [g.id])).rows[0]).toMatchObject({ oc_nombre: "OC 700.pdf", origen_nombre: "CARNIPROTEK S.A DE C.V" });
      expect((await q(A("mkt"), "select name from storage.objects where bucket_id='guias' and name=$1", [`${g.id}/oc-1-oc.pdf`])).rowCount).toBe(1);
    });

    it("guias: el vendedor pide, Marketplaces toma, pide datos y sube la guia; recordatorio a partir de 1 hora", async () => {
      const g = (await q(w.seller1, GUIA, ["F-1234"])).rows[0];
      expect(g).toMatchObject({ vendedor_id: w.ids.s1, estado: "solicitada" });
      expect(await notif(people.mkt.id, "guia_nueva", g.id)).toBe(1);
      expect((await q(w.seller2, "select id from public.guias where id=$1", [g.id])).rowCount).toBe(0);
      expect((await q(A("mkt"), "select id from public.guias where id=$1", [g.id])).rowCount).toBe(1);
      expect((await q(A("mkt"), "select id from public.quejas")).rowCount).toBe(0);
      expect(await failure(q(w.seller1, "select public.guia_mover($1,'en_proceso')", [g.id]))).toMatch(/Marketplaces/);
      expect(await failure(q(w.seller1, "select public.guia_recordar($1)", [g.id]))).toMatch(/1 hora/);
      await q(A("mkt"), "select public.guia_mover($1,'en_proceso')", [g.id]);
      await q(A("mkt"), "select public.guia_mover($1,'requiere_datos','Falta la colonia')", [g.id]);
      expect(await notif(w.ids.s1, "guia_requiere_datos", g.id)).toBe(1);
      await q(w.seller1, "update public.guias set colonia='Centro' where id=$1", [g.id]);
      expect((await q(w.seller1, "select estado from public.guias where id=$1", [g.id])).rows[0].estado).toBe("solicitada");
      expect(await notif(people.mkt.id, "guia_reenviada", g.id)).toBe(1);
      expect(await failure(q(A("mkt"), "select public.guia_mover($1,'lista','', '123', 'otra/guia.pdf')", [g.id]))).toMatch(/Sube el archivo/);
      await q(A("mkt"), "select public.guia_mover($1,'lista',null,'7788990011',$2,'guia.pdf')", [g.id, `${g.id}/guia.pdf`]);
      const done = (await q(w.seller1, "select estado, numero_rastreo, archivo_path from public.guias where id=$1", [g.id])).rows[0];
      expect(done).toMatchObject({ estado: "lista", numero_rastreo: "7788990011" });
      expect(await notif(w.ids.s1, "guia_lista", g.id)).toBe(1);
      expect((await q(w.seller1, "update public.guias set factura='X' where id=$1", [g.id])).rowCount).toBe(0);
      // Varios archivos: una guia por tarima, cada una con su numero.
      const gm = (await q(w.seller1, GUIA, ["F-3T"])).rows[0];
      expect(await failure(q(w.seller1, "select public.guia_archivo_agregar($1,$2,'t1.pdf','111','Tarima 1')", [gm.id, `${gm.id}/t1.pdf`]))).toMatch(/Marketplaces/);
      expect(await failure(q(A("mkt"), "select public.guia_archivo_agregar($1,$2,'t1.pdf','','Tarima 1')", [gm.id, `${gm.id}/t1.pdf`]))).toMatch(/numero de guia/);
      expect(await failure(q(A("mkt"), "select public.guia_archivo_agregar($1,'otra/t1.pdf','t1.pdf','111',null)", [gm.id]))).toMatch(/Sube el archivo/);
      await q(A("mkt"), "select public.guia_archivo_agregar($1,$2,'t1.pdf','111111','Tarima 1 · 350 kg')", [gm.id, `${gm.id}/t1.pdf`]);
      await q(A("mkt"), "select public.guia_archivo_agregar($1,$2,'t2.pdf','222222','Tarima 2 · 200 kg')", [gm.id, `${gm.id}/t2.pdf`]);
      await q(A("mkt"), "select public.guia_archivo_agregar($1,$2,'t3.pdf','333333',null)", [gm.id, `${gm.id}/t3.pdf`]);
      let gv = (await q(w.seller1, "select estado, numero_rastreo, archivo_path, jsonb_array_length(archivos) as n, archivos->1->>'bulto' as b from public.guias where id=$1", [gm.id])).rows[0];
      expect(gv).toMatchObject({ estado: "lista", numero_rastreo: "111111, 222222, 333333", archivo_path: `${gm.id}/t1.pdf`, n: 3, b: "Tarima 2 · 200 kg" });
      expect(await notif(w.ids.s1, "guia_lista", gm.id)).toBe(3);
      expect(await failure(q(w.seller1, "update public.guias set archivos='[]'::jsonb where id=$1", [gm.id]))).toMatch(/permission denied/);
      await q(A("mkt"), "select public.guia_archivo_quitar($1, 0)", [gm.id]);
      gv = (await q(w.seller1, "select estado, numero_rastreo, archivo_path from public.guias where id=$1", [gm.id])).rows[0];
      expect(gv).toMatchObject({ estado: "lista", numero_rastreo: "222222, 333333", archivo_path: `${gm.id}/t2.pdf` });
      await q(A("mkt"), "select public.guia_archivo_quitar($1, 0)", [gm.id]);
      await q(A("mkt"), "select public.guia_archivo_quitar($1, 0)", [gm.id]);
      gv = (await q(w.seller1, "select estado, numero_rastreo, archivo_path, archivos from public.guias where id=$1", [gm.id])).rows[0];
      expect(gv).toMatchObject({ estado: "en_proceso", numero_rastreo: null, archivo_path: null, archivos: [] });
      // Recordatorio: a partir de 4 horas, uno por hora.
      const g2 = (await q(w.seller1, GUIA, ["F-9"])).rows[0];
      await q("postgres", "update public.guias set solicitada_at = now() - interval '5 hours' where id=$1", [g2.id]);
      await q(w.seller1, "select public.guia_recordar($1)", [g2.id]);
      expect(await failure(q(w.seller1, "select public.guia_recordar($1)", [g2.id]))).toMatch(/menos de una hora/);
      expect(Number((await q("postgres", "select count(*) from public.notifications where user_id=$1 and tipo='guia_recordatorio' and ref_id=$2", [people.mkt.id, g2.id])).rows[0].count)).toBe(1);
      await q(w.seller1, "insert into public.guia_eventos (guia_id, tipo, nota) values ($1,'comentario','Es urgente, sale hoy')", [g2.id]);
      expect(await failure(q(w.seller2, "insert into public.guia_eventos (guia_id, tipo, nota) values ($1,'comentario','x')", [g2.id]))).toMatch(/row-level security/);
      expect(await failure(q(A("mkt"), "insert into public.guias (factura, destinatario, paqueteria, telefono, calle_numero, cp, ciudad, estado_geo, peso_kg) values ('F','X','DHL','6561234567','Av. Uno 100','32000','Juarez','Chihuahua',1)"))).toMatch(/row-level security/);
      // Partidas: dos tarimas distintas y bultos en la misma guia
      const partidas = JSON.stringify([{ empaque: "tarima", cantidad: 1, peso_kg: 350 }, { empaque: "tarima", cantidad: 1, peso_kg: 200 }, { empaque: "bulto", cantidad: 3, peso_kg: 12.5 }]);
      const gp = (await q(w.seller1, "insert into public.guias (factura, destinatario, paqueteria, telefono, calle_numero, cp, ciudad, estado_geo, peso_kg, bultos, empaque, partidas) values ('F-P','Foxconn','DHL','6561234567','Av. Uno 100','32000','Juarez','Chihuahua',587.5,5,'mixto',$1::jsonb) returning id, empaque", [partidas])).rows[0];
      expect(gp.empaque).toBe("mixto");
      await q(w.seller1, "update public.guias set partidas=$2::jsonb where id=$1", [gp.id, JSON.stringify([{ empaque: "bulto", cantidad: 1, peso_kg: 2 }])]);
      expect(await failure(q(w.seller1, "update public.guias set partidas='[]'::jsonb where id=$1", [gp.id]))).toMatch(/check/);
      await q(w.seller1, "update public.guias set valor_declarado=3758.3, valor_moneda='USD' where id=$1", [gp.id]);
      expect(await failure(q(w.seller1, "update public.guias set valor_moneda='EUR' where id=$1", [gp.id]))).toMatch(/check/);
      // Palomeo de partidas: solo Marketplaces; si cambian las partidas se reinicia.
      expect(await failure(q(w.seller1, "select public.guia_palomear($1, 0, true)", [gp.id]))).toMatch(/Marketplaces/);
      await q(A("mkt"), "select public.guia_palomear($1, 0, true)", [gp.id]);
      expect((await q(A("mkt"), "select public.guia_palomear($1, 2, true) as v", [gp.id])).rows[0].v).toEqual([0, 2]);
      expect((await q(A("mkt"), "select public.guia_palomear($1, 0, false) as v", [gp.id])).rows[0].v).toEqual([2]);
      await q(w.seller1, "update public.guias set partidas=$2::jsonb where id=$1", [gp.id, JSON.stringify([{ empaque: "bulto", cantidad: 2, peso_kg: 3 }])]);
      expect((await q("postgres", "select partidas_listas from public.guias where id=$1", [gp.id])).rows[0].partidas_listas).toEqual([]);
    });

    it("gerente e ISO leen ventas y bitacora de todos, sin escribir", async () => {
      const c = (await q(w.seller1, "insert into public.customers (nombre, tipo, giro, estado_geo, created_by) values ($1,'prospecto','X','Chihuahua',$2) returning id", [`Op ${randomUUID().slice(0, 6)}`, w.ids.s1])).rows[0].id;
      const b = (await q(w.seller1, "insert into public.bitacora (vendedor_id, customer_id, created_by) values ($1,$2,$1) returning id", [w.ids.s1, c])).rows[0].id;
      for (const k of ["gerente", "iso"]) {
        expect((await q(A(k), "select id from public.bitacora where id=$1", [b])).rowCount).toBe(1);
        expect((await q(A(k), "select id from public.customers where id=$1", [c])).rowCount).toBe(1);
        expect((await q(A(k), "update public.bitacora set necesidad='x' where id=$1", [b])).rowCount).toBe(0);
        expect((await q(A(k), "update public.customers set giro='x' where id=$1", [c])).rowCount).toBe(0);
      }
      expect((await q(A("mkt"), "select id from public.bitacora where id=$1", [b])).rowCount).toBe(0);
      expect((await q(A("mkt"), "select id from public.customers where id=$1", [c])).rowCount).toBe(0);
    });
  });
}
