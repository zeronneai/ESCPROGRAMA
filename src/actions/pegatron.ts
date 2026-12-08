"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/guards";
import { friendlyError } from "@/lib/quotes/server";
import { createClient } from "@/lib/supabase/server";
import type { Result } from "./requests";

const uuid = z.string().uuid();
const lineaSchema = z.object({
  item: z.string().trim().max(20).default(""),
  numero_parte: z.string().trim().max(80).default(""),
  descripcion: z.string().trim().min(1, "Falta la descripción de un renglón").max(500),
  cantidad: z.coerce.number({ message: "Cantidad inválida" }).positive("La cantidad debe ser mayor a 0"),
  unidad: z.string().trim().max(20).default(""),
  entrega: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  articulo_esc: z.string().trim().min(2, "Escribe el artículo ESC en cada renglón").max(200),
});
const ocSchema = z.object({
  po_numero: z.string().trim().min(3, "Escribe el número de la orden de compra (P/O)").max(40),
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  moneda: z.enum(["USD", "MXN"]).nullable().optional(),
  notas: z.string().trim().max(1000).default(""),
  tipo: z.enum(["linea", "sobrepedido"], { message: "Elige si la orden es De línea o Sobrepedido" }),
  lineas: z.array(lineaSchema).min(1, "La orden no tiene renglones").max(200),
});
export type OcPegatronInput = z.input<typeof ocSchema>;

const sinTablas = (m: string) => /pegatron_crear|pegatron_oc|pegatron_pedido/.test(m) ? "Primero corre la actualización 0053 en Supabase." : friendlyError(m);

/** La jefa de ventas sube la OC de Pegatron con el articulo ESC de cada renglon. */
export async function crearPedidoPegatronAction(fd: FormData): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const u = await requireUser();
  if (u.rol !== "jefe_ventas") return { ok: false, error: "Solo la jefa de ventas sube pedidos de Pegatron." };
  let datos: unknown;
  try {
    datos = JSON.parse(String(fd.get("datos") ?? "{}"));
  } catch {
    return { ok: false, error: "Datos inválidos" };
  }
  const p = ocSchema.safeParse(datos);
  if (!p.success) {
    const i = p.error.issues[0];
    return { ok: false, error: i.path[0] === "lineas" && typeof i.path[1] === "number" ? `Renglón ${i.path[1] + 1}: ${i.message}` : i.message };
  }
  const file = fd.get("file");
  if (file instanceof File && file.size > 10 * 1024 * 1024) return { ok: false, error: "El PDF pesa más de 10 MB" };
  const supabase = await createClient();
  const { data: id, error } = await supabase.rpc("pegatron_crear", { p: p.data });
  if (error || !id) return { ok: false, error: sinTablas(error?.message ?? "No se pudo guardar") };
  if (file instanceof File && file.size > 0) {
    const path = `${id}/${Date.now()}.pdf`;
    const up = await supabase.storage.from("pegatron").upload(path, file, { contentType: "application/pdf" });
    if (!up.error) await supabase.rpc("pegatron_archivo", { p_id: id, p_path: path, p_nombre: file.name.slice(0, 200) });
  }
  revalidatePath("/pedidos-pegatron");
  return { ok: true, id: String(id) };
}

/** La jefa cambia la seccion (de linea / sobrepedido) de una OC. */
export async function tipoPegatronAction(id: string, tipo: "linea" | "sobrepedido"): Promise<Result> {
  const u = await requireUser();
  if (u.rol !== "jefe_ventas") return { ok: false, error: "Solo la jefa de ventas cambia la sección." };
  if (!uuid.safeParse(id).success || !["linea", "sobrepedido"].includes(tipo)) return { ok: false, error: "Datos inválidos" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("pegatron_tipo", { p_id: id, p_tipo: tipo });
  if (error) return { ok: false, error: /pegatron_tipo/.test(error.message) ? "Primero corre la actualización 0064 en Supabase." : friendlyError(error.message) };
  revalidatePath("/pedidos-pegatron", "layout");
  return { ok: true };
}

/** El comprador marca como pedidos todos los renglones pendientes de un articulo en una seccion. */
export async function marcarArticuloPedidoAction(lineas: string[]): Promise<Result> {
  const u = await requireUser();
  if (u.rol !== "comprador") return { ok: false, error: "Solo el comprador marca lo pedido." };
  const ids = z.array(uuid).min(1).max(500).safeParse(lineas);
  if (!ids.success) return { ok: false, error: "Renglones inválidos" };
  const supabase = await createClient();
  for (const id of ids.data) {
    const { error } = await supabase.rpc("pegatron_pedido", { p_linea: id, p_pedido: true });
    if (error) return { ok: false, error: sinTablas(error.message) };
  }
  revalidatePath("/pedidos-pegatron", "layout");
  return { ok: true };
}

/** ¿Ya se subio esa P/O? */
export async function poPegatronUsadaAction(po: string): Promise<{ id: string; folio: string } | null> {
  await requireUser();
  const supabase = await createClient();
  const { data } = await supabase.from("pegatron_oc").select("id, folio").ilike("po_numero", po.trim()).maybeSingle();
  return (data as { id: string; folio: string } | null) ?? null;
}

/** El comprador marca (o desmarca) que ya pidio el articulo. */
export async function marcarPedidoPegatronAction(lineaId: string, pedido: boolean): Promise<Result> {
  const u = await requireUser();
  if (u.rol !== "comprador") return { ok: false, error: "Solo el comprador marca lo pedido." };
  if (!uuid.safeParse(lineaId).success) return { ok: false, error: "Renglón inválido" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("pegatron_pedido", { p_linea: lineaId, p_pedido: pedido });
  if (error) return { ok: false, error: sinTablas(error.message) };
  revalidatePath("/pedidos-pegatron", "layout");
  return { ok: true };
}

/** La jefa corrige el articulo ESC de un renglon (mientras no este pedido). */
export async function articuloEscAction(lineaId: string, articulo: string): Promise<Result> {
  const u = await requireUser();
  if (u.rol !== "jefe_ventas") return { ok: false, error: "Solo la jefa de ventas cambia el artículo ESC." };
  if (!uuid.safeParse(lineaId).success) return { ok: false, error: "Renglón inválido" };
  const a = articulo.trim();
  if (a.length < 2 || a.length > 200) return { ok: false, error: "Escribe el artículo ESC" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("pegatron_oc_lineas").update({ articulo_esc: a }).eq("id", lineaId).select("id");
  if (error) return { ok: false, error: sinTablas(error.message) };
  if (!data?.length) return { ok: false, error: "Ese renglón ya se pidió: ya no se puede cambiar." };
  revalidatePath("/pedidos-pegatron", "layout");
  return { ok: true };
}

/** El comprador: hay en inventario (se surte del almacen y ya no sale por pedir), o quitarlo. */
export async function hayInventarioPegatronAction(lineas: string[], si: boolean, cantidad?: number | null, /** Nuestro codigo (si es uno solo): lo contado tambien corrige el inventario del sistema. */ clave?: string | null, /** Piezas nuestras por unidad de Pegatron (lo contado viene en unidades de Pegatron). */ factor?: number | null): Promise<Result<{ surtido: number; falta: number }>> {
  const u = await requireUser();
  if (u.rol !== "comprador") return { ok: false, error: "Solo el comprador marca lo que hay en inventario." };
  const ids = z.array(uuid).min(1).max(500).safeParse(lineas);
  if (!ids.success) return { ok: false, error: "Renglones inválidos" };
  if (si && cantidad != null && !(cantidad > 0)) return { ok: false, error: "Pon cuántos hay en inventario." };
  const supabase = await createClient();
  // Lo que hay se reparte entre los renglones (la entrega mas proxima primero).
  const { data: ls } = await supabase.from("pegatron_oc_lineas").select("id, cantidad, entrega").in("id", ids.data);
  const orden = ((ls ?? []) as { id: string; cantidad: string; entrega: string | null }[]).sort((a, b) => (a.entrega ?? "9999").localeCompare(b.entrega ?? "9999"));
  let resto = cantidad ?? Infinity;
  let surtido = 0;
  let total = 0;
  for (const l of orden) {
    const c = Number(l.cantidad);
    total += c;
    const toca = si ? Math.min(c, resto) : 0;
    if (si && toca <= 0) continue;
    const args: Record<string, unknown> = { p_linea: l.id, p_si: si };
    if (si) args.p_cantidad = toca;
    // Lo que hay contado en el almacen (puede ser mas de lo que pide la orden).
    if (si && cantidad != null) args.p_contado = cantidad;
    const { error } = await supabase.rpc("pegatron_inventario", args);
    if (error) return { ok: false, error: /pegatron_inventario|p_cantidad|p_contado/.test(error.message) ? (/p_contado/.test(error.message) ? "Falta correr la actualización 0116 en la base." : "Falta correr la actualización 0114 en la base.") : sinTablas(error.message) };
    resto -= toca;
    surtido += toca;
  }
  // Lo que se conto es el inventario real de ese codigo: se guarda tambien como inventario del sistema
  // (asi "hay al momento" y "hay X en inventario" dicen lo mismo).
  if (si && cantidad != null && clave?.trim()) await supabase.rpc("inventario_conteo_guardar", { p_clave: clave.trim(), p_existencia: cantidad * (factor && factor > 0 ? factor : 1) });
  revalidatePath("/pedidos-pegatron", "layout");
  return { ok: true, surtido, falta: Math.max(0, total - surtido) };
}

/** Jefa de ventas o comprador: ligar el numero de parte de Pegatron con nuestros codigos (separados por coma). */
export async function ligarPartePegatronAction(parte: string, claves: string, factor?: number | null): Promise<Result> {
  const u = await requireUser();
  if (u.rol !== "comprador" && u.rol !== "jefe_ventas") return { ok: false, error: "Solo la jefa de ventas o el comprador ligan los códigos." };
  const lista = [...new Set(String(claves ?? "").split(/[,;\n]+/).map((c) => c.trim().toUpperCase()).filter(Boolean))].slice(0, 20);
  const supabase = await createClient();
  if (factor != null && !(factor > 0)) return { ok: false, error: "Las piezas por unidad deben ser mayores a 0." };
  let { error } = await supabase.rpc("pegatron_parte_guardar", { p_parte: parte, p_claves: lista, ...(factor != null ? { p_factor: factor } : {}) });
  // Sin la 0120 la funcion no acepta el factor.
  if (error && /p_factor|function/i.test(error.message) && (factor ?? 1) === 1) ({ error } = await supabase.rpc("pegatron_parte_guardar", { p_parte: parte, p_claves: lista }));
  if (error) return { ok: false, error: /p_factor/.test(error.message) ? "Falta correr la actualización 0120 en la base." : /pegatron_parte_guardar/.test(error.message) ? "Falta correr la actualización 0117 en la base." : sinTablas(error.message) };
  revalidatePath("/pedidos-pegatron", "layout");
  return { ok: true };
}

/** Comprador o jefa: corregir a mano cuanto hay de un codigo (null = volver a lo del kardex). */
export async function conteoInventarioAction(clave: string, existencia: number | null): Promise<Result> {
  const u = await requireUser();
  if (u.rol !== "comprador" && u.rol !== "jefe_ventas") return { ok: false, error: "Solo el comprador o la jefa de ventas corrigen el inventario." };
  if (existencia != null && !(existencia >= 0)) return { ok: false, error: "Pon cuántos hay (0 o más)." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("inventario_conteo_guardar", { p_clave: clave, p_existencia: existencia });
  if (error) return { ok: false, error: /inventario_conteo_guardar/.test(error.message) ? "Falta correr la actualización 0118 en la base." : sinTablas(error.message) };
  revalidatePath("/pedidos-pegatron", "layout");
  return { ok: true };
}

/** Ya lo pedi con cantidad (por cada codigo nuestro): queda como compra pendiente de recibir. */
export async function pedirConCantidadPegatronAction(input: { lineas: string[]; items: { clave: string | null; cantidad: number }[]; articulo: string; parte: string | null; unidad: string | null }): Promise<Result> {
  const u = await requireUser();
  if (u.rol !== "comprador") return { ok: false, error: "Solo el comprador marca lo pedido." };
  const ids = z.array(uuid).min(1).max(500).safeParse(input.lineas);
  if (!ids.success) return { ok: false, error: "Renglones inválidos" };
  const items = (input.items ?? []).filter((i) => Number(i.cantidad) > 0).slice(0, 20).map((i) => ({ clave: i.clave, cantidad: Number(i.cantidad) }));
  if (!items.length) return { ok: false, error: "Pon cuántos pediste." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("pegatron_compra_crear", { p_lineas: ids.data, p_items: items, p_articulo: input.articulo.slice(0, 200), p_parte: input.parte, p_unidad: input.unidad });
  if (error) return { ok: false, error: /pegatron_compra_crear/.test(error.message) ? "Falta correr la actualización 0119 en la base." : sinTablas(error.message) };
  revalidatePath("/pedidos-pegatron", "layout");
  return { ok: true };
}

/** Compra pendiente: ya llego (suma al inventario), deshacer o cancelar. */
export async function recibirCompraPegatronAction(id: string, accion: "recibir" | "deshacer" | "cancelar", cantidad?: number | null): Promise<Result> {
  const u = await requireUser();
  if (u.rol !== "comprador") return { ok: false, error: "Solo el comprador marca lo recibido." };
  if (!uuid.safeParse(id).success) return { ok: false, error: "Compra inválida" };
  if (accion === "recibir" && cantidad != null && !(cantidad >= 0)) return { ok: false, error: "Cantidad inválida" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("pegatron_compra_recibir", { p_id: id, p_cantidad: accion === "recibir" ? (cantidad ?? null) : null, p_accion: accion });
  if (error) return { ok: false, error: sinTablas(error.message) };
  revalidatePath("/pedidos-pegatron", "layout");
  return { ok: true };
}

/** Ligar en automatico los numeros de parte con nuestra clave ESC- (por el nombre del catalogo). */
export async function ligarAutomaticoPegatronAction(partes: string[]): Promise<Result<{ filas: { parte: string; clave: string | null; como: string }[] }>> {
  const u = await requireUser();
  if (u.rol !== "comprador" && u.rol !== "jefe_ventas") return { ok: false, error: "Solo el comprador o la jefa de ventas ligan los códigos." };
  const lista = [...new Set((partes ?? []).map((p) => String(p ?? "").trim()).filter(Boolean))].slice(0, 500);
  if (!lista.length) return { ok: false, error: "No hay números de parte por ligar." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("pegatron_auto_ligar", { p_partes: lista });
  if (error) return { ok: false, error: /pegatron_auto_ligar/.test(error.message) ? "Falta correr la actualización 0138 en la base." : sinTablas(error.message) };
  revalidatePath("/pedidos-pegatron", "layout");
  return { ok: true, filas: (data ?? []) as { parte: string; clave: string | null; como: string }[] };
}
