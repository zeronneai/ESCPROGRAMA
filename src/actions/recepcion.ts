"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/guards";
import { friendlyError } from "@/lib/quotes/server";
import { createClient } from "@/lib/supabase/server";
import type { Result } from "./requests";

const pagoSchema = z.object({
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Falta la fecha de un pago"),
  monto: z.coerce.number().positive("Falta el monto de un pago"),
  moneda: z.enum(["MXN", "USD"]).default("MXN"),
  forma: z.enum(["transferencia", "deposito", "cheque", "efectivo", "otro"]).default("transferencia"),
  referencia: z.string().max(120).optional().default(""),
  ventas: z.array(z.string().uuid()).min(1, "Cada pago debe cubrir al menos una factura"),
});
const entregaSchema = z.object({ notas: z.string().max(1000).optional().default(""), pagos: z.array(pagoSchema).min(1, "Agrega al menos un pago"), vendedor: z.string().uuid().optional() });

const falta = (m: string) => /facturas_entregar|factura_revisar|factura_entrega_nota|does not exist/.test(m);

function revalidar(vendedor?: string) {
  revalidatePath("/vendedor/recepcion-facturas");
  revalidatePath("/finanzas/recepcion", "layout");
  if (vendedor) revalidatePath(`/finanzas/recepcion/${vendedor}`);
  revalidatePath("/inicio");
}

/** El vendedor entrega sus facturas cobradas a finanzas, agrupadas por el pago con que se cobraron. */
export async function entregarFacturasAction(input: unknown): Promise<Result<{ id: string }>> {
  await requireUser();
  const p = entregaSchema.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Datos inválidos" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("facturas_entregar", { p: p.data });
  if (error) return { ok: false, error: falta(error.message) ? "Falta correr la actualización 0070 en la base." : friendlyError(error.message) };
  revalidar(p.data.vendedor);
  if (p.data.vendedor) revalidatePath(`/apoyo/${p.data.vendedor}`, "layout");
  return { ok: true, id: data as string };
}

/** Finanzas: recibida, rechazada (con motivo) o regresarla a por revisar. */
export async function revisarFacturaAction(id: string, estado: "por_revisar" | "recibida" | "rechazada", motivo?: string): Promise<Result> {
  await requireUser();
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "Factura inválida" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("factura_revisar", { p_id: id, p_estado: estado, p_motivo: (motivo ?? "").slice(0, 500) || null });
  if (error) return { ok: false, error: falta(error.message) ? "Falta correr la actualización 0070 en la base." : friendlyError(error.message) };
  revalidar();
  return { ok: true };
}

/** Finanzas o el comprador reciben (o rechazan) un abono. "por_recibir" lo deshace. */
export async function revisarAbonoAction(id: string, estado: "por_recibir" | "recibida" | "rechazada", motivo?: string): Promise<Result> {
  await requireUser();
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "Abono inválido" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("abono_revisar", { p_id: id, p_estado: estado, p_motivo: (motivo ?? "").slice(0, 500) || null });
  if (error) return { ok: false, error: /abono_revisar/.test(error.message) ? "Falta correr la actualización 0121 en la base." : friendlyError(error.message) };
  revalidar();
  return { ok: true };
}

/** Un pago identificado como pago total en realidad era un abono: la factura vuelve a por cobrar con lo que resta. */
export async function ventaEsAbonoAction(ventaId: string, total?: number | null): Promise<Result<{ pct: number; total: number; resta: number }>> {
  await requireUser();
  if (!z.string().uuid().safeParse(ventaId).success) return { ok: false, error: "Factura inválida" };
  if (total != null && !(Number.isFinite(total) && total > 0 && total < 1_000_000_000)) return { ok: false, error: "Pon el total de la factura (con IVA)" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("venta_es_abono", { p_venta: ventaId, p_total: total ?? null });
  if (error) return { ok: false, error: /venta_es_abono/.test(error.message) && /function|schema cache/i.test(error.message) ? "Falta correr la actualización 0121 en la base." : friendlyError(error.message) };
  revalidar();
  revalidatePath("/vendedor/bitacora");
  revalidatePath("/vendedor/conciliaciones");
  const d = (data ?? {}) as { pct?: number; total?: number; resta?: number };
  return { ok: true, pct: Number(d.pct ?? 0), total: Number(d.total ?? 0), resta: Number(d.resta ?? 0) };
}

/** Anotacion en una entrega (finanzas o el vendedor). */
export async function notaEntregaAction(entregaId: string, texto: string): Promise<Result> {
  await requireUser();
  if (!z.string().uuid().safeParse(entregaId).success) return { ok: false, error: "Entrega inválida" };
  if (!texto.trim()) return { ok: false, error: "Escribe la anotación" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("factura_entrega_nota", { p_entrega: entregaId, p_texto: texto.slice(0, 1000) });
  if (error) return { ok: false, error: falta(error.message) ? "Falta correr la actualización 0070 en la base." : friendlyError(error.message) };
  revalidar();
  return { ok: true };
}
