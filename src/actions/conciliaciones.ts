"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/guards";
import { friendlyError } from "@/lib/quotes/server";
import { apoyaA } from "@/lib/apoyo";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { Result } from "./requests";

const falta = (m: string) => /conciliacion_|conciliaciones|does not exist/.test(m);
const msg = (m: string) => (falta(m) ? "Falta correr la actualización 0076 en la base." : /COMISION_FALTA/.test(m) ? "Antes de marcarla pagada, pon la comisión de cada artículo." : friendlyError(m.replace(/^FECHA_PAGO_MAL:\s*/, "")));

function revalidar() {
  revalidatePath("/finanzas/conciliaciones", "layout");
  revalidatePath("/vendedor/conciliaciones");
  revalidatePath("/vendedor/bitacora");
  revalidatePath("/vendedor/recepcion-facturas");
  revalidatePath("/mis-pagos");
}

const abono = z.object({
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  descripcion: z.string().max(500),
  referencia: z.string().max(80).nullable().optional(),
  monto: z.number().positive().max(999_999_999),
});
const estadoSchema = z.object({
  banco: z.string().min(1).max(40),
  cuenta: z.string().max(30).nullable(),
  moneda: z.enum(["MXN", "USD"]),
  desde: z.string().nullable(),
  hasta: z.string().nullable(),
  abonos: z.array(abono).min(1, "El estado de cuenta no trae abonos").max(5000),
});

/** Cuentas de banco que ya se han subido (para elegir cuando el PDF no trae el numero, como el formato nuevo de BBVA). */
export async function cuentasConciliacionAction(): Promise<{ banco: string; cuenta: string; moneda: string }[]> {
  await requireUser();
  const supabase = await createClient();
  const { data } = await supabase.from("conciliaciones").select("banco, cuenta, moneda, created_at").not("cuenta", "is", null).order("created_at", { ascending: false }).limit(300);
  const vistos = new Set<string>();
  const out: { banco: string; cuenta: string; moneda: string }[] = [];
  for (const c of (data ?? []) as { banco: string; cuenta: string; moneda: string }[]) {
    const k = `${c.banco}|${c.cuenta}|${c.moneda}`;
    if (vistos.has(k)) continue;
    vistos.add(k);
    out.push({ banco: c.banco, cuenta: c.cuenta, moneda: c.moneda });
  }
  return out;
}

/** Finanzas sube el estado de cuenta: el PDF (se guarda) y los abonos que ya se leyeron en el navegador. */
export async function subirConciliacionAction(fd: FormData): Promise<Result<{ id: string; nuevos: number; repetidos: number }>> {
  await requireUser();
  let datos: unknown;
  try {
    datos = JSON.parse(String(fd.get("datos") ?? ""));
  } catch {
    return { ok: false, error: "Datos inválidos" };
  }
  const p = estadoSchema.safeParse(datos);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Datos inválidos" };
  const supabase = await createClient();
  let archivo_path: string | null = null;
  let nombre_archivo: string | null = null;
  const f = fd.get("pdf");
  if (f instanceof File && f.size > 0) {
    if (f.size > 15 * 1024 * 1024) return { ok: false, error: "El PDF pesa más de 15 MB" };
    archivo_path = `${new Date().getFullYear()}/${randomUUID()}.pdf`;
    nombre_archivo = f.name.slice(0, 200);
    const { error } = await supabase.storage.from("conciliaciones").upload(archivo_path, f, { contentType: "application/pdf" });
    if (error) return { ok: false, error: /bucket/i.test(error.message) ? "Falta correr la actualización 0076 en la base." : friendlyError(error.message) };
  }
  const { data, error } = await supabase.rpc("conciliacion_subir", { p: { ...p.data, archivo_path, nombre_archivo } });
  if (error) return { ok: false, error: msg(error.message) };
  revalidar();
  const r = data as { id: string; nuevos: number; repetidos: number };
  return { ok: true, ...r };
}

export interface FacturaBuscada {
  folio: string;
  venta_id: string | null;
  cliente: string | null;
  monto: number | null;
  moneda: string | null;
  fecha: string | null;
  pagada: boolean;
  /** Factura de antes de noviembre (solo folio y total): no lleva comision en el portal. */
  anterior?: boolean;
  /** % cobrado de la factura antes de este abono */
  cobrado: number;
  lineas: { id: string; clave: string | null; descripcion: string; cantidad: number | null; importe: number | null; envio: number | null; comision_pct: number | null }[];
}

/** El vendedor escribe folios: se buscan en SUS ventas (para saber si ya la subio y si le falta comision). */
export async function buscarFacturasAction(folios: string[], vendedorId?: string): Promise<Result<{ facturas: FacturaBuscada[] }>> {
  const u = await requireUser();
  // La jefa de ventas, la gerente o el CEO revisan en la bitacora del vendedor a cuyo nombre identifican el pago.
  const vid = vendedorId && vendedorId !== u.id ? vendedorId : u.id;
  if (vid !== u.id && !z.string().uuid().safeParse(vid).success) return { ok: false, error: "No autorizado." };
  const lista = [...new Set(folios.map((f) => f.trim().toUpperCase()).filter(Boolean))].slice(0, 30);
  if (!lista.length) return { ok: true, facturas: [] };
  const sesion = await createClient();
  // Quien lleva la bitacora de otro vendedor (ej. Berenice la de Jose Ortiz) no ve sus ventas: se buscan con permisos del servidor.
  const apoyo = vid !== u.id && !["jefe_ventas", "gerente", "ceo"].includes(u.rol);
  if (apoyo && !(await apoyaA(sesion, vid))) return { ok: false, error: "No autorizado." };
  const supabase = apoyo ? createAdminClient() : sesion;
  const { data, error } = await supabase
    .from("ventas")
    .select("id, factura, fecha, monto, moneda, porcentaje_cobrado, anterior, created_at, customers(nombre)")
    .eq("vendedor_id", vid)
    .eq("tipo", "venta")
    .is("cancelada_at", null)
    .not("factura", "is", null)
    .order("created_at", { ascending: false })
    .limit(3000);
  if (error) return { ok: false, error: friendlyError(error.message) };
  type V = { id: string; factura: string; fecha: string; monto: string | null; moneda: string; porcentaje_cobrado: string; anterior?: boolean; customers: { nombre: string } | null };
  // El folio se compara sin espacios ni guiones (FP 5736 = FP-5736 = FP5736).
  const norm = (f: string) => f.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const porFolio = new Map<string, V>();
  for (const v of (data ?? []) as unknown as V[]) {
    const k = norm(v.factura);
    if (!porFolio.has(k)) porFolio.set(k, v);
  }
  const ids = lista.map((f) => porFolio.get(norm(f))?.id).filter(Boolean) as string[];
  const lineas = new Map<string, FacturaBuscada["lineas"]>();
  if (ids.length) {
    const traer = (cols: string) => supabase.from("venta_lineas").select(cols).in("venta_id", ids).order("created_at");
    let r = await traer("id, venta_id, descripcion, cantidad, importe, envio, comision_pct, created_at, articulos(clave)");
    if (r.error) r = await traer("id, venta_id, descripcion, cantidad, importe, comision_pct, created_at, articulos(clave)");
    type L = { id: string; venta_id: string; descripcion: string; cantidad: string | null; importe: string | null; envio?: string | null; comision_pct: string | null; articulos: { clave: string } | null };
    for (const l of (r.data ?? []) as unknown as L[]) {
      const x = lineas.get(l.venta_id) ?? [];
      x.push({ id: l.id, clave: l.articulos?.clave ?? null, descripcion: l.descripcion, cantidad: l.cantidad == null ? null : Number(l.cantidad), importe: l.importe == null ? null : Number(l.importe), envio: l.envio == null ? null : Number(l.envio), comision_pct: l.comision_pct == null ? null : Number(l.comision_pct) });
      lineas.set(l.venta_id, x);
    }
  }
  return {
    ok: true,
    facturas: lista.map((folio) => {
      const v = porFolio.get(norm(folio));
      return v
        ? { folio, venta_id: v.id, cliente: v.customers?.nombre ?? null, monto: v.monto == null ? null : Number(v.monto), moneda: v.moneda, fecha: v.fecha.slice(0, 10), pagada: Number(v.porcentaje_cobrado) >= 100, cobrado: Number(v.porcentaje_cobrado ?? 0), anterior: !!v.anterior, lineas: lineas.get(v.id) ?? [] }
        : { folio, venta_id: null, cliente: null, monto: null, moneda: null, fecha: null, pagada: false, cobrado: 0, lineas: [] };
    }),
  };
}

/** El vendedor toma un abono con la(s) factura(s) que paga. */
export async function tomarPagoAction(movId: string, folios: string[], aNombre?: { vendedor?: string | null; para?: string | null }, parciales: string[] = []): Promise<Result<{ resultado: { folio: string; estado: string; tardio?: boolean }[] }>> {
  await requireUser();
  if (!z.string().uuid().safeParse(movId).success) return { ok: false, error: "Pago inválido" };
  if (aNombre?.vendedor && !z.string().uuid().safeParse(aNombre.vendedor).success) return { ok: false, error: "Vendedor inválido" };
  const supabase = await createClient();
  const args: Record<string, unknown> = { p_mov: movId, p_folios: folios.map((f) => f.trim()).filter(Boolean).slice(0, 30) };
  if (aNombre?.vendedor) args.p_vendedor = aNombre.vendedor;
  else if (aNombre?.para?.trim()) args.p_para = aNombre.para.trim().slice(0, 80);
  if (parciales.length) args.p_parciales = parciales.map((f) => f.trim()).filter(Boolean).slice(0, 30);
  const { data, error } = await supabase.rpc("conciliacion_tomar", args);
  if (error) return { ok: false, error: parciales.length && /p_parciales|function/i.test(error.message) ? "Falta correr la actualización 0105 en la base." : msg(error.message) };
  revalidar();
  return { ok: true, resultado: (data ?? []) as { folio: string; estado: string; tardio?: boolean }[] };
}

const anteriorSchema = z.object({ folio: z.string().trim().min(2, "Pon el folio").max(40), total: z.number().positive("Pon el total neto (con IVA)").max(999_999_999), fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pon la fecha de la factura") });

/**
 * Jefa de ventas, gerente o CEO: identificar un pago a nombre de un vendedor. Las facturas de antes de noviembre
 * que no estan en su bitacora se registran ahi (folio, fecha y total neto) y quedan pagadas o como abono.
 */
export async function identificarParaAction(input: { movId: string; vendedor: string; folios: string[]; anteriores: { folio: string; total: number; fecha: string }[]; parciales: string[]; moneda: "MXN" | "USD" }): Promise<Result<{ resultado: { folio: string; estado: string; tardio?: boolean }[] }>> {
  const u = await requireUser();
  if (!z.string().uuid().safeParse(input.movId).success || !z.string().uuid().safeParse(input.vendedor).success) return { ok: false, error: "Datos inválidos" };
  const ants = z.array(anteriorSchema).max(30).safeParse(input.anteriores ?? []);
  if (!ants.success) return { ok: false, error: ants.error.issues[0]?.message ?? "Datos inválidos" };
  for (const a of ants.data) if (a.fecha >= "2026-11-01") return { ok: false, error: `${a.folio}: la fecha es de noviembre o después; esa factura se sube con su PDF.` };
  const supabase = await createClient();
  if (!["jefe_ventas", "gerente", "ceo"].includes(u.rol) && !(await apoyaA(supabase, input.vendedor))) return { ok: false, error: "No autorizado." };
  for (const a of ants.data) {
    const { error } = await supabase.rpc("venta_anterior_crear", { p_folio: a.folio, p_total: a.total, p_moneda: input.moneda === "USD" ? "USD" : "MXN", p_fecha: a.fecha, p_vendedor: input.vendedor });
    if (error) return { ok: false, error: /p_vendedor|venta_anterior_crear/.test(error.message) ? "Falta correr la actualización 0143 en la base." : `${a.folio}: ${friendlyError(error.message)}` };
  }
  const args: Record<string, unknown> = { p_mov: input.movId, p_folios: input.folios.map((f) => f.trim()).filter(Boolean).slice(0, 30), p_vendedor: input.vendedor };
  const parciales = (input.parciales ?? []).map((f) => f.trim()).filter(Boolean).slice(0, 30);
  if (parciales.length) args.p_parciales = parciales;
  const { data, error } = await supabase.rpc("conciliacion_tomar", args);
  if (error) return { ok: false, error: msg(error.message) };
  revalidar();
  revalidatePath(`/apoyo/${input.vendedor}`, "layout");
  return { ok: true, resultado: (data ?? []) as { folio: string; estado: string; tardio?: boolean }[] };
}

/** Una factura de un pago ya identificado que quedo "no esta en la bitacora" y es de antes de noviembre: se completa. */
export async function completarAnteriorAction(filaId: string, total: number, fecha: string, abono: boolean): Promise<Result<{ estado: string }>> {
  await requireUser();
  if (!z.string().uuid().safeParse(filaId).success) return { ok: false, error: "Factura inválida" };
  if (!(total > 0) || total > 999_999_999) return { ok: false, error: "Pon el total neto (con IVA)" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha ?? "")) return { ok: false, error: "Pon la fecha de la factura" };
  if (fecha >= "2026-11-01") return { ok: false, error: "La fecha es de noviembre o después: esa factura se sube con su PDF en la bitácora y se liga sola." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("conciliacion_completar_anterior", { p_fila: filaId, p_total: total, p_fecha: fecha, p_abono: abono });
  if (error) return { ok: false, error: /conciliacion_completar_anterior/.test(error.message) ? "Falta correr la actualización 0143 en la base." : friendlyError(error.message) };
  revalidar();
  revalidatePath("/vendedor/recepcion-facturas");
  return { ok: true, estado: String(data ?? "") };
}

/** Soltar un abono tomado. */
export async function soltarPagoAction(movId: string): Promise<Result> {
  await requireUser();
  if (!z.string().uuid().safeParse(movId).success) return { ok: false, error: "Pago inválido" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("conciliacion_soltar", { p_mov: movId });
  if (error) return { ok: false, error: msg(error.message) };
  revalidar();
  return { ok: true };
}

/** Marcar pagada una factura ligada a un abono (cuando ya tiene su comision). */
export async function marcarPagadaConciliacionAction(filaId: string): Promise<Result> {
  await requireUser();
  if (!z.string().uuid().safeParse(filaId).success) return { ok: false, error: "Factura inválida" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("conciliacion_marcar_pagada", { p_fila: filaId });
  if (error) return { ok: false, error: msg(error.message) };
  revalidar();
  return { ok: true };
}

/** Jefa, gerente, CEO o comprador: el pago ya se habia identificado antes del portal (con sus folios). */
export async function marcarPrevioAction(movId: string, folios: string, nota: string, para: string): Promise<Result<{ n: number }>> {
  const u = await requireUser();
  if (!["jefe_ventas", "gerente", "ceo", "comprador", "aux_finanzas", "supervisor_finanzas"].includes(u.rol)) return { ok: false, error: "Solo finanzas, la jefa de ventas, la gerente, el CEO o el comprador." };
  if (!z.string().uuid().safeParse(movId).success) return { ok: false, error: "Pago inválido" };
  const fin = u.rol === "aux_finanzas" || u.rol === "supervisor_finanzas";
  const lista = [...new Set(String(folios ?? "").toUpperCase().split(/[\s,;]+/).map((f) => f.trim()).filter(Boolean))].slice(0, 500);
  if (!lista.length && (fin || !nota.trim())) return { ok: false, error: fin ? "Pon los folios de las facturas." : "Pon los folios de las facturas o una nota." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("conciliacion_marcar_previo", { p_mov: movId, p_folios: lista, p_nota: nota.trim() || null, p_para: para.trim() || null });
  if (error) return { ok: false, error: /conciliacion_marcar_previo/.test(error.message) ? "Falta correr la actualización 0087 en la base." : fin && /permiso|42501/i.test(error.message) ? "Falta correr la actualización 0096 en la base." : friendlyError(error.message) };
  revalidatePath("/finanzas/conciliaciones");
  revalidatePath("/vendedor/conciliaciones");
  return { ok: true, n: Number(data ?? 0) };
}

export async function quitarPrevioAction(movId: string): Promise<Result> {
  const u = await requireUser();
  if (!["jefe_ventas", "gerente", "ceo", "comprador", "aux_finanzas", "supervisor_finanzas"].includes(u.rol)) return { ok: false, error: "No autorizado." };
  if (!z.string().uuid().safeParse(movId).success) return { ok: false, error: "Pago inválido" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("conciliacion_quitar_previo", { p_mov: movId });
  if (error) return { ok: false, error: friendlyError(error.message) };
  revalidatePath("/finanzas/conciliaciones");
  revalidatePath("/vendedor/conciliaciones");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Estados de cuenta diarios (recordatorio de finanzas)
// ---------------------------------------------------------------------------
const FIN = ["aux_finanzas", "supervisor_finanzas", "gerente", "ceo"];

export async function agregarCuentaDiariaAction(banco: string, cuenta: string, nombre: string, moneda: "MXN" | "USD"): Promise<Result> {
  const u = await requireUser();
  if (!FIN.includes(u.rol)) return { ok: false, error: "Solo finanzas." };
  const num = String(cuenta ?? "").replace(/\D/g, "");
  if (num.length < 4 || num.length > 20) return { ok: false, error: "Pon el número de cuenta (como sale en el estado de cuenta)." };
  if (!String(banco ?? "").trim()) return { ok: false, error: "Pon el banco." };
  const supabase = await createClient();
  const { error } = await supabase.from("conciliacion_cuentas").upsert({ banco: banco.trim().slice(0, 40), cuenta: num, nombre: nombre.trim().slice(0, 80) || null, moneda: moneda === "USD" ? "USD" : "MXN", activo: true }, { onConflict: "cuenta" });
  if (error) return { ok: false, error: /conciliacion_cuentas/.test(error.message) ? "Falta correr la actualización 0098 en la base." : friendlyError(error.message) };
  revalidatePath("/finanzas/conciliaciones");
  return { ok: true };
}

export async function quitarCuentaDiariaAction(id: string): Promise<Result> {
  const u = await requireUser();
  if (!FIN.includes(u.rol)) return { ok: false, error: "Solo finanzas." };
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "Cuenta inválida" };
  const supabase = await createClient();
  const { error } = await supabase.from("conciliacion_cuentas").update({ activo: false }).eq("id", id);
  if (error) return { ok: false, error: friendlyError(error.message) };
  revalidatePath("/finanzas/conciliaciones");
  return { ok: true };
}

/** La cuenta no tuvo abonos hoy (no hay estado de cuenta que subir). */
export async function sinAbonosHoyAction(id: string, quitar = false): Promise<Result> {
  const u = await requireUser();
  if (u.rol !== "aux_finanzas" && u.rol !== "supervisor_finanzas") return { ok: false, error: "Solo finanzas." };
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "Cuenta inválida" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("estado_cuenta_sin_abonos", { p_cuenta: id, p_quitar: quitar });
  if (error) return { ok: false, error: friendlyError(error.message) };
  revalidatePath("/finanzas/conciliaciones");
  return { ok: true };
}

/** Factura de antes de noviembre que no esta en la bitacora: se registra solo con folio y total neto (con IVA). */
export async function ventaAnteriorAction(folio: string, total: number, moneda: "MXN" | "USD", fecha: string): Promise<Result<{ id: string }>> {
  await requireUser();
  const f = z.string().trim().min(2, "Pon el folio").max(40).safeParse(folio);
  const t = z.number().positive("Pon el total neto (con IVA)").max(999_999_999).safeParse(total);
  if (!f.success) return { ok: false, error: f.error.issues[0].message };
  if (!t.success) return { ok: false, error: `${f.data}: pon el total neto (con IVA)` };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha ?? "")) return { ok: false, error: `${f.data}: pon la fecha de la factura` };
  if (fecha >= "2026-11-01") return { ok: false, error: `${f.data}: la fecha es de noviembre o después; esa factura se sube con su PDF.` };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("venta_anterior_crear", { p_folio: f.data, p_total: t.data, p_moneda: moneda === "USD" ? "USD" : "MXN", p_fecha: fecha });
  if (error) return { ok: false, error: /venta_anterior_crear/.test(error.message) ? "Falta correr la actualización 0108 en la base." : friendlyError(error.message) };
  revalidar();
  return { ok: true, id: String(data) };
}

const comisionLinea = z.object({
  id: z.string().uuid(),
  importe: z.union([z.null(), z.coerce.number().min(0, "Importe inválido").max(999_999_999)]),
  comision_pct: z.union([z.null(), z.coerce.number().min(0, "El % va de 0 a 100").max(100, "El % va de 0 a 100")]),
  envio: z.coerce.number().min(0, "Envío inválido").max(999_999_999).optional(),
});
const identificarSchema = z.object({
  movId: z.string().uuid("Pago inválido"),
  folios: z.array(z.string().trim().min(1).max(40)).min(1, "Escribe el folio de la factura").max(30),
  parciales: z.array(z.string().trim().min(1).max(40)).max(30).default([]),
  anteriores: z.array(z.object({ folio: z.string().trim().min(2, "Pon el folio").max(40), total: z.number().positive().max(999_999_999), fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })).max(30).default([]),
  moneda: z.enum(["MXN", "USD"]).default("MXN"),
  comisiones: z.array(z.object({ ventaId: z.string().uuid(), folio: z.string().max(40), lineas: z.array(comisionLinea).max(200) })).max(30).default([]),
});

/**
 * Identificar un pago en UN solo envio: registra las facturas de antes de noviembre, guarda la comision de las
 * que quedan pagadas y liga el pago. Antes eran varias llamadas en fila (y cada una recargaba la pagina), por eso
 * tardaba mucho cuando eran varias facturas.
 */
export async function identificarPagoAction(input: unknown): Promise<Result<{ resultado: { folio: string; estado: string; tardio?: boolean }[] }>> {
  await requireUser();
  const p = identificarSchema.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Datos inválidos" };
  const d = p.data;
  for (const a of d.anteriores) {
    if (a.fecha >= "2026-11-01") return { ok: false, error: `${a.folio}: la fecha es de noviembre o después; esa factura se sube con su PDF.` };
  }
  const supabase = await createClient();
  // 1) Facturas de antes de noviembre (todas a la vez).
  const ants = await Promise.all(d.anteriores.map((a) => supabase.rpc("venta_anterior_crear", { p_folio: a.folio, p_total: a.total, p_moneda: d.moneda, p_fecha: a.fecha }).then((r) => ({ a, error: r.error }))));
  const malA = ants.find((x) => x.error);
  if (malA?.error) return { ok: false, error: /venta_anterior_crear/.test(malA.error.message) ? "Falta correr la actualización 0108 en la base." : `${malA.a.folio}: ${friendlyError(malA.error.message)}` };
  // 2) Comision de las que se van a marcar pagadas (todas a la vez).
  const coms = await Promise.all(d.comisiones.map((c) => supabase.rpc("venta_comisiones", { p_venta: c.ventaId, p_lineas: c.lineas }).then((r) => ({ c, error: r.error }))));
  const malC = coms.find((x) => x.error);
  if (malC?.error) return { ok: false, error: `${malC.c.folio}: ${friendlyError(malC.error.message)}` };
  // 3) Ligar el pago.
  const args: Record<string, unknown> = { p_mov: d.movId, p_folios: d.folios };
  if (d.parciales.length) args.p_parciales = d.parciales;
  const { data, error } = await supabase.rpc("conciliacion_tomar", args);
  if (error) return { ok: false, error: d.parciales.length && /p_parciales|function/i.test(error.message) ? "Falta correr la actualización 0105 en la base." : msg(error.message) };
  revalidar();
  if (d.comisiones.length) revalidatePath("/ventas/comisiones");
  return { ok: true, resultado: (data ?? []) as { folio: string; estado: string; tardio?: boolean }[] };
}

/** Jefa de ventas o gerente: avisar a que vendedor es un pago (null = quitar el aviso). */
export async function asignarPagoAction(movId: string, vendedorId: string | null): Promise<Result> {
  await requireUser();
  if (!z.string().uuid().safeParse(movId).success) return { ok: false, error: "Pago inválido" };
  if (vendedorId && !z.string().uuid().safeParse(vendedorId).success) return { ok: false, error: "Vendedor inválido" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("conciliacion_asignar", { p_mov: movId, p_vendedor: vendedorId });
  if (error) return { ok: false, error: /conciliacion_asignar/.test(error.message) ? "Falta correr la actualización 0112 en la base." : friendlyError(error.message) };
  revalidar();
  return { ok: true };
}
