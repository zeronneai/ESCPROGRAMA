import Link from "next/link";
import { DateTime } from "luxon";
import { ComisionesTabla } from "@/components/ventas/comisiones-tabla";
import { LeerImportes } from "@/components/ventas/leer-importes";
import { Card, FilterChip, PageHeader } from "@/components/ui";
import { corteDe, cortePrevio, corteSiguiente, diaPago, type ComFactura, type ComVendedor, type ModoComisiones } from "@/lib/comisiones";
import { PagarQuincena } from "@/components/ventas/pagar-quincena";
import { getBusinessSettings } from "@/lib/quotes/server";
import { PERIODS, periodRange, type Period } from "@/lib/stats/sales-summary";
import { createClient } from "@/lib/supabase/server";

type Ver = "quincena" | "pendientes" | "por_revisar" | "pagadas" | "por_cobrar" | "todas" | "revisadas";
type Campo = "pago" | "factura";
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

const fechaTxt = (d: string) => (d.startsWith("2000") || d.startsWith("2100") ? (d.startsWith("2000") ? "inicio" : "hoy") : new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" }));

export type ComisionesParams = { p?: string; ver?: string; campo?: string; desde?: string; hasta?: string; q?: string };

const diaTxt = (c: string) => new Date(`${c}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" });

/**
 * Comisiones por vendedor y por factura.
 * - Jefa de ventas (y CEO, gerente): todos los vendedores, en /ventas/comisiones.
 * - Vendedor: solo las suyas, en /vendedor/comisiones (vendedorId).
 */
export async function ComisionesVista({ sp, ruta, modo, vendedorId }: { sp: ComisionesParams; ruta: string; modo: ModoComisiones; vendedorId?: string }) {
  const periodo = (PERIODS.some((x) => x.id === sp.p) ? sp.p : "mes") as Period;
  const opciones: { id: Ver; label: string }[] =
    modo === "gerente" ? [{ id: "quincena", label: "Por quincena" }, { id: "revisadas", label: "Revisadas por la jefa" },
      { id: "por_revisar", label: "Por revisar · info" }, { id: "pendientes", label: "Pendientes · info" }, { id: "por_cobrar", label: "Por cobrar · info" }, { id: "todas", label: "Todas · info" }]
    : modo === "jefa" ? [{ id: "por_revisar", label: "Por revisar" }, { id: "quincena", label: "Por quincena" }, { id: "pendientes", label: "Pendientes" }, { id: "por_cobrar", label: "Por cobrar" }, { id: "todas", label: "Todas" }]
    : [{ id: "quincena", label: "Por quincena" }, { id: "pendientes", label: "Pendientes" }, { id: "por_cobrar", label: "Por cobrar" }, { id: "todas", label: "Todas" }];
  const ver: Ver = sp.ver === "pagadas" ? "quincena" : opciones.find((o) => o.id === sp.ver)?.id ?? opciones[0].id;
  const quincena = ver === "quincena";
  // Gerente: lo que paga es lo revisado; lo demas lo ve como informativo.
  const informativo = modo === "gerente" && ver !== "revisadas" && ver !== "quincena";
  // Pendientes (pagadas sin comision completa) y por revisar: todas, sin importar la fecha.
  const sinFecha = ver === "pendientes" || ver === "por_revisar" || quincena;
  // Por cobrar no tiene fecha de pago: se filtra por la fecha de la factura.
  const campo: Campo = ver === "por_cobrar" || sp.campo === "factura" ? "factura" : "pago";
  const propio = !!(sp.desde && FECHA.test(sp.desde)) || !!(sp.hasta && FECHA.test(sp.hasta));
  const supabase = await createClient();
  const cfg = await getBusinessSettings(supabase);
  const ahora = DateTime.now().setZone(cfg.timezone);
  const { from, to } = periodRange(periodo, ahora);
  // Quincena abierta (la que se pagara en el siguiente corte) y la elegida.
  const abierta = corteDe(ahora.year, ahora.month, ahora.day, ahora.hour, ahora.minute);
  const corte = sp.q && /^\d{4}-\d{2}-(10|25)$/.test(sp.q) ? sp.q : abierta;
  const { data: pagadasRows, error: errCortes } = await supabase.from("comision_cortes").select("corte");
  const cortesPagados = new Set((pagadasRows ?? []).map((r) => String(r.corte)));
  const sinCortes = !!errCortes;
  const d0 = propio ? (sp.desde && FECHA.test(sp.desde) ? sp.desde : "2000-01-01") : from.toISODate()!;
  const d1 = propio ? (sp.hasta && FECHA.test(sp.hasta) ? sp.hasta : "2100-12-31") : to.toISODate()!;
  const col = campo === "pago" ? "fecha_cobro" : "fecha";

  const armar = (lineasCols: string, extra = sinCortes ? ", comision_descuento_pct, comision_quincena" : ", comision_descuento_pct, comision_quincena, comision_corte") => {
  let q = supabase
    .from("ventas")
    .select(`id, vendedor_id, factura, fecha, fecha_cobro, monto, moneda, porcentaje_cobrado, comision_revisada_at${extra}, customers(nombre), venta_lineas(${lineasCols})`)
    .eq("tipo", "venta")
    .is("cancelada_at", null)
    .order("fecha", { ascending: false })
    .limit(5000);
  if (vendedorId) q = q.eq("vendedor_id", vendedorId);
  if (ver === "pagadas" || ver === "pendientes" || ver === "por_revisar" || quincena) q = q.gte("porcentaje_cobrado", 100);
  if (quincena) q = q.eq(sinCortes ? "id" : "comision_corte", sinCortes ? "00000000-0000-0000-0000-000000000000" : corte);
  if (ver === "por_cobrar") q = q.lt("porcentaje_cobrado", 100);
  if (ver === "revisadas") q = q.not("comision_revisada_at", "is", null);
  if (ver === "por_revisar") q = q.is("comision_revisada_at", null);
  if (!sinFecha) q = q.gte(col, d0).lte(col, d1);
  return q;
  };
  // Sin la actualizacion 0075 todavia no existe el envio por articulo.
  const [r0, { data: vends }] = await Promise.all([armar("id, descripcion, cantidad, importe, envio, comision_pct, comision, articulos(clave)"), supabase.from("profiles").select("id, nombre").in("rol", ["vendedor", "jefe_ventas"])]);
  // Sin la 0077 todavia no hay descuento por identificar tarde; sin la 0075, no hay envio.
  const r1 = r0.error && /comision_descuento|comision_quincena/.test(r0.error.message) ? await armar("id, descripcion, cantidad, importe, envio, comision_pct, comision, articulos(clave)", "") : r0;
  const { data, error } = r1.error && /envio/.test(r1.error.message) ? await armar("id, descripcion, cantidad, importe, comision_pct, comision, articulos(clave)", "") : r1;
  const nombres = new Map((vends ?? []).map((p) => [p.id as string, p.nombre as string]));

  type L = { id: string; descripcion: string; cantidad: string | null; importe: string | null; envio?: string | null; comision_pct: string | null; comision: string | null; articulos: { clave: string } | null };
  type V = { id: string; vendedor_id: string; factura: string | null; fecha: string; fecha_cobro: string | null; monto: string | null; moneda: string; porcentaje_cobrado: string; comision_revisada_at: string | null; comision_descuento_pct?: string | null; comision_quincena?: string | null; comision_corte?: string | null; customers: { nombre: string } | null; venta_lineas: L[] };
  const porVend = new Map<string, ComVendedor>();
  for (const v of (data ?? []) as unknown as V[]) {
    const lineas = (v.venta_lineas ?? []).map((l) => ({
      id: l.id, clave: l.articulos?.clave ?? null, descripcion: l.descripcion, cantidad: l.cantidad == null ? null : Number(l.cantidad),
      importe: l.importe == null ? null : Number(l.importe), envio: l.envio == null ? null : Number(l.envio), pct: l.comision_pct == null ? null : Number(l.comision_pct), comision: l.comision == null ? null : Number(l.comision),
    }));
    const f: ComFactura = {
      id: v.id, factura: v.factura, cliente: v.customers?.nombre ?? "Cliente", fecha: v.fecha.slice(0, 10), fecha_cobro: v.fecha_cobro, moneda: v.moneda,
      monto: v.monto == null ? null : Number(v.monto), pagada: Number(v.porcentaje_cobrado) >= 100, revisada: !!v.comision_revisada_at, lineas,
      descuento: Number(v.comision_descuento_pct ?? 0), quincena: v.comision_corte ?? v.comision_quincena ?? null,
      corte: v.comision_corte ?? null, cortePagada: !!v.comision_corte && cortesPagados.has(v.comision_corte),
      comision: Math.round(lineas.reduce((a, l) => a + (l.comision ?? 0), 0) * (1 - Number(v.comision_descuento_pct ?? 0) / 100) * 100) / 100, faltan: lineas.filter((l) => l.pct == null || l.importe == null).length,
    };
    // Lo de quincenas ya pagadas ya no sale como pendiente ni por revisar.
    if ((ver === "pendientes" || ver === "por_revisar") && f.cortePagada) continue;
    if (ver === "pendientes" && !f.faltan) continue;
    if (ver === "por_revisar" && f.faltan) continue;
    const g = porVend.get(v.vendedor_id) ?? { id: v.vendedor_id, nombre: nombres.get(v.vendedor_id) ?? "Vendedor", facturas: [] };
    g.facturas.push(f);
    porVend.set(v.vendedor_id, g);
  }
  const vendedores = [...porVend.values()].sort((a, b) => a.nombre.localeCompare(b.nombre));
  const base: Record<string, string> = { p: periodo, ver, campo, ...(quincena ? { q: corte } : {}), ...(propio ? { desde: sp.desde ?? "", hasta: sp.hasta ?? "" } : {}) };
  const qs = (x: Record<string, string>) => {
    const o = { ...base, ...x };
    // Al elegir un periodo rapido se quita el rango propio.
    if ("p" in x) { delete o.desde; delete o.hasta; }
    return `${ruta}?${new URLSearchParams(o).toString()}`;
  };

  return (
    <div className="space-y-5">
      {modo === "vendedor" ? (
        <PageHeader title="Mis comisiones" subtitle="Pon la comisión de cada artículo de tus facturas (importe sin IVA × %). Pendientes = ventas ya pagadas a las que les falta comisión. Si una ya está pagada solo puedes llenar lo que falta; para corregir, avísale a la jefa de ventas." />
      ) : (
        <>
          <Link href="/ventas" className="text-sm text-slate-500 hover:text-slate-800">← Resumen de ventas</Link>
          <PageHeader
            title="Comisiones"
            subtitle={modo === "gerente" ? "Lo que pagas es lo revisado por la jefa de ventas. En las vistas · info ves todo lo demás, solo para que estés al tanto." : "Revisa la comisión de cada factura (puedes corregirla) y márcala como revisada: así le aparece a la gerente para pagarla."}
          />
        </>
      )}
      {error && <Card className="border-amber-200 bg-amber-50 text-sm text-amber-900">{/comision_revisada/.test(error.message) ? "Falta correr la actualización 0074 en la base." : /comision/.test(error.message) ? "Falta correr la actualización 0072 en la base." : error.message}</Card>}
      <Card className="space-y-3 p-4">
        {opciones.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {opciones.map((o) => <FilterChip key={o.id} href={qs({ ver: o.id })} active={ver === o.id}>{o.label}</FilterChip>)}
          </div>
        )}
        {quincena && (
          <QuincenaBanner corte={corte} abierta={abierta} pagadas={cortesPagados} qs={(c) => qs({ q: c })} modo={modo} sinCortes={sinCortes} />
        )}
        {!sinFecha && <>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-600">Filtrar por:</span>
          {ver !== "por_cobrar" && <FilterChip href={qs({ campo: "pago" })} active={campo === "pago"}>Fecha de pago</FilterChip>}
          <FilterChip href={qs({ campo: "factura" })} active={campo === "factura"}>Fecha de la factura</FilterChip>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {PERIODS.map((p) => <FilterChip key={p.id} href={qs({ p: p.id })} active={!propio && periodo === p.id}>{p.label}</FilterChip>)}
        </div>
        <form method="get" className="flex flex-wrap items-end gap-2 text-sm">
          <input type="hidden" name="ver" value={ver} />
          <input type="hidden" name="campo" value={campo} />
          <label className="text-xs font-medium text-slate-600">Desde<input type="date" name="desde" defaultValue={propio ? sp.desde : d0} className="block rounded border border-slate-300 px-2 py-1.5 text-sm" /></label>
          <label className="text-xs font-medium text-slate-600">Hasta<input type="date" name="hasta" defaultValue={propio ? sp.hasta : d1} className="block rounded border border-slate-300 px-2 py-1.5 text-sm" /></label>
          <button type="submit" className="rounded-md bg-slate-800 px-3 py-1.5 font-medium text-white">Filtrar</button>
        </form>
        </>}
        <p className="text-xs text-slate-500">
          {quincena ? (modo === "gerente" ? "Se paga lo revisado por la jefa de ventas; lo que todavía no revisa sale aparte como informativo." : "Facturas que se marcaron pagadas en esta quincena (por la fecha y hora en que se registró el pago en el portal).")
            : ver === "pendientes" ? "Ventas ya pagadas a las que les falta la comisión de algún artículo (todas las fechas, sin las de quincenas ya pagadas)."
            : ver === "por_revisar" ? "Ventas pagadas con la comisión completa que todavía no revisas (todas las fechas)."
            : `${ver === "pagadas" ? "Ventas cobradas al 100%" : ver === "por_cobrar" ? "Ventas que todavía no se cobran al 100% (su comisión puede cambiar)" : ver === "revisadas" ? "Comisiones revisadas" : "Todas las ventas"} con ${campo === "pago" ? "fecha de pago" : "fecha de factura"} del ${fechaTxt(d0)} al ${fechaTxt(d1)}.`}
        </p>
      </Card>
      {modo !== "gerente" && !error && <LeerImportes />}
      {modo === "gerente" && informativo && (
        <p className="rounded-md bg-slate-100 px-3 py-2 text-sm text-slate-700">ℹ️ Vista informativa: aquí ves todo lo de los vendedores aunque la jefa de ventas todavía no lo revise. Lo que se paga es solo lo revisado.</p>
      )}
      <ComisionesTabla vendedores={vendedores} modo={modo} informativo={informativo} />
    </div>
  );
}


/** Quincena elegida: que dias entran, si ya se pago, y las quincenas de alrededor para cambiar. */
export function QuincenaBanner({ corte, abierta, pagadas, qs, modo, sinCortes }: { corte: string; abierta: string; pagadas: Set<string>; qs: (c: string) => string; modo: ModoComisiones; sinCortes: boolean }) {
  if (sinCortes) return <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">Falta correr la actualización 0133 en la base para ver las comisiones por quincena.</p>;
  // Chips: la siguiente (si hay identificadas tarde), la abierta y las 6 anteriores.
  const lista: string[] = [corteSiguiente(abierta), abierta];
  for (let i = 0; i < 6; i++) lista.push(cortePrevio(lista[lista.length - 1]));
  if (!lista.includes(corte)) lista.push(corte);
  const pagada = pagadas.has(corte);
  const enCurso = corte === abierta;
  const futura = corte > abierta;
  const desde = cortePrevio(corte);
  const estado = pagada ? { cls: "bg-green-600 text-white", t: "✓ Ya pagada" }
    : enCurso ? { cls: "bg-sky-600 text-white", t: `En curso: el corte es el ${diaTxt(corte)} a las 10:00 am` }
    : futura ? { cls: "bg-slate-200 text-slate-700", t: "Siguiente quincena (identificadas tarde)" }
    : { cls: "bg-amber-500 text-white", t: `Corte cerrado, se paga el ${diaTxt(diaPago(corte))}` };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {lista.map((c) => (
          <FilterChip key={c} href={qs(c)} active={c === corte}>
            Pago {diaTxt(diaPago(c))}{pagadas.has(c) ? " ✓" : c === abierta ? " · en curso" : ""}
          </FilterChip>
        ))}
      </div>
      <div className={`rounded-xl border-2 p-4 ${pagada ? "border-green-300 bg-green-50" : enCurso ? "border-sky-300 bg-sky-50" : "border-amber-300 bg-amber-50"}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-lg font-bold text-slate-900">Quincena que se paga el {new Date(`${diaPago(corte)}T12:00:00`).toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p>
          <span className={`rounded-full px-3 py-1 text-sm font-semibold ${estado.cls}`}>{estado.t}</span>
        </div>
        <p className="mt-1 text-sm text-slate-700">
          Entran las facturas que se registraron pagadas del <b>{diaTxt(desde)} a las 10:00 am</b> al <b>{diaTxt(corte)} a las 9:59 am</b>.
          {" "}Las identificadas tarde en Conciliaciones pasan a la quincena siguiente.
        </p>
        {modo === "gerente" && !futura && !enCurso && <PagarQuincena corte={corte} pagada={pagada} />}
        {modo === "gerente" && enCurso && <p className="mt-2 text-xs text-slate-500">Se puede marcar como pagada después del corte.</p>}
      </div>
    </div>
  );
}
