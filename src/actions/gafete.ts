"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";

/** Guarda (o quita) la foto del gafete: la propia o, si es el comprador, la de cualquiera. */
export async function gafeteFotoAction(id: string, foto: string | null): Promise<{ ok: boolean; error?: string }> {
  const u = await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "Usuario inválido" };
  if (id !== u.id && u.rol !== "comprador") return { ok: false, error: "Solo puedes cambiar tu foto." };
  if (foto && (!foto.startsWith("data:image/") || foto.length > 400000)) return { ok: false, error: "La foto es muy grande." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("gafete_foto_guardar", { p_id: id, p_foto: foto });
  if (error) return { ok: false, error: /gafete_foto_guardar/.test(error.message) ? "Falta correr la actualización 0127." : error.message };
  revalidatePath("/gafete");
  revalidatePath("/comprador/gafetes");
  return { ok: true };
}

/** Datos de la vuelta del gafete (contacto de emergencia, sangre, alergias): los propios o, si es el comprador, de cualquiera. */
export async function gafeteDatosAction(
  id: string,
  d: { emergencia_nombre?: string; emergencia_parentesco?: string; emergencia_telefono?: string; sangre?: string; alergias?: string },
): Promise<{ ok: boolean; error?: string }> {
  const u = await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "Usuario inválido" };
  if (id !== u.id && u.rol !== "comprador") return { ok: false, error: "Solo puedes cambiar tus datos." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("gafete_datos_guardar", { p_id: id, p: d });
  if (error) return { ok: false, error: /gafete_datos_guardar/.test(error.message) ? "Falta correr la actualización 0128." : error.message };
  revalidatePath("/gafete");
  revalidatePath("/comprador/gafetes");
  return { ok: true };
}
