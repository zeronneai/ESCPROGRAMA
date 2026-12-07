"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/guards";
import { friendlyError } from "@/lib/quotes/server";
import { createClient } from "@/lib/supabase/server";
import { bitacoraSchema, type BitacoraInput } from "@/lib/validation/bitacora";
import type { Result } from "./requests";

async function requireSeller() {
  const u = await requireUser();
  if (u.rol !== "vendedor" && u.rol !== "jefe_ventas") throw new Error("No autorizado");
  return u;
}
const uuid = z.string().uuid();
const refresh = (id?: string) => {
  revalidatePath("/vendedor/bitacora");
  if (id) revalidatePath(`/vendedor/bitacora/${id}`);
};

export async function createBitacoraAction(
  customerId: string,
  input: BitacoraInput,
  articulos: { articulo_id: string; cantidad: number | null }[] = [],
): Promise<Result<{ id: string }>> {
  const u = await requireSeller();
  if (!uuid.safeParse(customerId).success) return { ok: false, error: "Elige el cliente o prospecto" };
  const parsed = bitacoraSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const supabase = await createClient();
  // Si al dar de alta el prospecto ya se le creo su renglon (vacio), se llena ese en vez de duplicarlo.
  const { data: vacio } = await supabase
    .from("bitacora")
    .select("id")
    .eq("customer_id", customerId)
    .eq("vendedor_id", u.id)
    .eq("resultado", "abierta")
    .is("archived_at", null)
    .is("necesidad", null)
    .is("comentarios", null)
    .is("fecha_catalogo", null)
    .is("fecha_muestra", null)
    .is("fecha_cotizacion", null)
    .is("fecha_pedido", null)
    .gte("created_at", new Date(Date.now() - 2 * 86400_000).toISOString())
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const { data, error } = vacio
    ? await supabase.from("bitacora").update({ ...parsed.data }).eq("id", vacio.id).select("id").single()
    : await supabase
        .from("bitacora")
        .insert({ ...parsed.data, customer_id: customerId, vendedor_id: u.id, created_by: u.id })
        .select("id")
        .single();
  if (error) return { ok: false, error: friendlyError(error.message) };
  const arts = articulos.filter((a) => uuid.safeParse(a.articulo_id).success).slice(0, 50);
  if (arts.length) {
    await supabase.from("bitacora_articulos").insert(arts.map((a) => ({ bitacora_id: data.id, articulo_id: a.articulo_id, cantidad: a.cantidad && a.cantidad > 0 ? a.cantidad : null })));
  }
  refresh();
  return { ok: true, id: data.id };
}

/**
 * Al elegir (o dar de alta) un prospecto en "Nuevo prospecto", se le crea de una vez su renglon en
 * Prospeccion. Asi ya no "desaparece" si el vendedor no le da Guardar (o eligio uno que ya existia).
 */
export async function asegurarProspectoAction(customerId: string): Promise<Result> {
  const u = await requireSeller();
  if (!uuid.safeParse(customerId).success) return { ok: false, error: "Cliente inválido" };
  const supabase = await createClient();
  const { data: ya } = await supabase.from("bitacora").select("id").eq("customer_id", customerId).eq("vendedor_id", u.id).eq("resultado", "abierta").is("archived_at", null).limit(1);
  if (ya?.length) return { ok: true };
  const { error } = await supabase.from("bitacora").insert({ customer_id: customerId, vendedor_id: u.id, created_by: u.id, origen: "vendedor" });
  if (error) return { ok: false, error: friendlyError(error.message) };
  refresh();
  revalidatePath("/ventas", "layout");
  return { ok: true };
}

export async function updateBitacoraAction(id: string, input: BitacoraInput): Promise<Result> {
  const u = await requireSeller();
  if (!uuid.safeParse(id).success) return { ok: false, error: "Registro inválido" };
  const parsed = bitacoraSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { data, error } = await supabase.from("bitacora").update({ ...parsed.data, vendedor_id: u.id }).eq("id", id).select("id");
  if (error) return { ok: false, error: friendlyError(error.message) };
  if (!data?.length) return { ok: false, error: "No tienes permiso para editar este registro." };
  refresh(id);
  return { ok: true };
}

export async function addBitacoraCommentAction(id: string, nota: string): Promise<Result> {
  const u = await requireSeller();
  if (!uuid.safeParse(id).success) return { ok: false, error: "Registro inválido" };
  const n = z.string().trim().min(2, "Escribe el comentario").max(2000).safeParse(nota);
  if (!n.success) return { ok: false, error: n.error.issues[0].message };
  const supabase = await createClient();
  const { error } = await supabase.from("bitacora_eventos").insert({ bitacora_id: id, tipo: "comentario", nota: n.data, created_by: u.id });
  if (error) return { ok: false, error: friendlyError(error.message) };
  refresh(id);
  return { ok: true };
}

/** Un registro sin vendedor (sitio web) pasa a ser de quien lo toma. */
export async function claimBitacoraAction(id: string): Promise<Result> {
  const u = await requireSeller();
  if (!uuid.safeParse(id).success) return { ok: false, error: "Registro inválido" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("bitacora").update({ vendedor_id: u.id }).eq("id", id).is("vendedor_id", null).select("id");
  if (error) return { ok: false, error: friendlyError(error.message) };
  if (!data?.length) return { ok: false, error: "Otro vendedor ya lo tomó." };
  refresh(id);
  return { ok: true };
}

export async function archiveBitacoraAction(id: string, archive: boolean): Promise<Result> {
  const u = await requireSeller();
  if (!uuid.safeParse(id).success) return { ok: false, error: "Registro inválido" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("bitacora")
    .update({ archived_at: archive ? new Date().toISOString() : null, vendedor_id: u.id })
    .eq("id", id)
    .select("id");
  if (error) return { ok: false, error: friendlyError(error.message) };
  if (!data?.length) return { ok: false, error: "No tienes permiso para editar este registro." };
  refresh(id);
  return { ok: true };
}


/** Poner en pausa (o reanudar) un prospecto: mientras esta en pausa no corre el seguimiento. */
export async function pausaBitacoraAction(id: string, pausar: boolean, motivo?: string): Promise<Result> {
  await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "Registro inválido" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("bitacora_pausa", { p_id: id, p_pausar: pausar, p_motivo: (motivo ?? "").slice(0, 300) || null });
  if (error) return { ok: false, error: /bitacora_pausa/.test(error.message) ? "Falta correr la actualización 0065 en la base." : friendlyError(error.message) };
  revalidatePath("/vendedor/bitacora", "layout");
  revalidatePath("/ventas", "layout");
  return { ok: true };
}

/** Une el prospecto con el cliente de su factura (cuando la factura salio con otro nombre). */
export async function unirProspectoAction(bitacoraId: string, clienteId: string): Promise<Result> {
  await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(bitacoraId) || !/^[0-9a-f-]{36}$/i.test(clienteId)) return { ok: false, error: "Datos inválidos" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("prospecto_unir_cliente", { p_bitacora: bitacoraId, p_cliente: clienteId });
  if (error) return { ok: false, error: /prospecto_unir_cliente/.test(error.message) ? "Falta correr la actualización 0067 en la base." : friendlyError(error.message) };
  revalidatePath("/vendedor/bitacora", "layout");
  revalidatePath("/ventas", "layout");
  return { ok: true };
}
