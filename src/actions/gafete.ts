"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";

/** Guarda (o quita) la foto del gafete: la propia o, si es el comprador, la de cualquiera. */
export async function gafeteFotoAction(id: string, foto: string | null): Promise<{ ok: boolean; error?: string }> {
  await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "Usuario inválido" };
  if (foto && (!foto.startsWith("data:image/") || foto.length > 400000)) return { ok: false, error: "La foto es muy grande." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("gafete_foto_guardar", { p_id: id, p_foto: foto });
  if (error) return { ok: false, error: /gafete_foto_guardar/.test(error.message) ? "Falta correr la actualización 0127." : error.message };
  revalidatePath("/gafete");
  revalidatePath("/gafetes");
  return { ok: true };
}

/** Datos de la vuelta del gafete (contacto de emergencia, sangre, alergias): los propios o, si es el comprador, de cualquiera. */
export async function gafeteDatosAction(
  id: string,
  d: { emergencia_nombre?: string; emergencia_parentesco?: string; emergencia_telefono?: string; sangre?: string; alergias?: string; curp?: string; nss?: string },
): Promise<{ ok: boolean; error?: string }> {
  await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "Usuario inválido" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("gafete_datos_guardar", { p_id: id, p: d });
  if (error) return { ok: false, error: /gafete_datos_guardar/.test(error.message) ? "Falta correr la actualización 0128." : error.message };
  revalidatePath("/gafete");
  revalidatePath("/gafetes");
  return { ok: true };
}

/** Puesto que sale en el gafete (se guarda en Vacaciones). */
export async function gafetePuestoAction(id: string, puesto: string): Promise<{ ok: boolean; error?: string }> {
  await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "Persona inválida" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("gafete_puesto_guardar", { p_id: id, p_puesto: puesto });
  if (error) return { ok: false, error: /gafete_puesto_guardar/.test(error.message) ? "Falta correr la actualización 0129." : error.message };
  revalidatePath("/gafetes");
  return { ok: true };
}

/** Alta de un colaborador sin portal desde Gafetes. */
export async function gafeteExternoAltaAction(nombre: string, puesto: string): Promise<{ ok: boolean; error?: string }> {
  await requireUser();
  const supabase = await createClient();
  const { error } = await supabase.rpc("gafete_externo_alta", { p_nombre: nombre, p_puesto: puesto });
  if (error) return { ok: false, error: /gafete_externo_alta/.test(error.message) ? "Falta correr la actualización 0129." : error.message };
  revalidatePath("/gafetes");
  revalidatePath("/rrhh/gerencia");
  return { ok: true };
}

/** Corregir el nombre de un colaborador sin portal (los dados de alta a mano). */
export async function gafeteNombreAction(id: string, nombre: string): Promise<{ ok: boolean; error?: string }> {
  await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "Persona inválida" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("gafete_nombre_guardar", { p_id: id, p_nombre: nombre });
  if (error) return { ok: false, error: /gafete_nombre_guardar/.test(error.message) ? "Falta correr la actualización 0136." : error.message };
  revalidatePath("/gafetes");
  revalidatePath("/rrhh/gerencia");
  return { ok: true };
}
