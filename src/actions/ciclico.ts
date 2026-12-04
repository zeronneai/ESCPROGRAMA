"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/guards";
import { ALMACEN } from "@/lib/almacen";
import { friendlyError } from "@/lib/quotes/server";
import { createClient } from "@/lib/supabase/server";
import type { Result } from "./requests";

const esAlmacen = (rol: string) => (ALMACEN as readonly string[]).includes(rol);
const renglones = z
  .array(z.object({ clave: z.string().trim().min(1).max(60), columnas: z.array(z.number().min(0, "No puede ser negativo").max(1e9).nullable()).max(30), nota: z.string().trim().max(300).optional() }))
  .min(1, "No hay nada que guardar")
  .max(1000);

/** Guarda todo lo capturado con la misma fecha y hora. */
export async function guardarCiclicoAction(input: z.input<typeof renglones>): Promise<Result<{ at: string; renglones: number }>> {
  const u = await requireUser();
  if (!esAlmacen(u.rol)) return { ok: false, error: "Solo almacén captura el inventario cíclico." };
  const p = renglones.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("inv_ciclico_guardar", { p_renglones: p.data.map((r) => ({ ...r, columnas: r.columnas.map((c) => (c == null ? "" : String(c))) })) });
  if (error) return { ok: false, error: friendlyError(error.message) };
  revalidatePath("/almacen/ciclico");
  const d = data as { at: string; renglones: number };
  return { ok: true, at: d.at, renglones: d.renglones };
}

export async function cerrarCicloAction(id: string): Promise<Result> {
  const u = await requireUser();
  if (!esAlmacen(u.rol)) return { ok: false, error: "Solo almacén cierra el ciclo." };
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "Ciclo inválido" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("inv_ciclico_cerrar", { p_ciclo: id });
  if (error) return { ok: false, error: friendlyError(error.message) };
  revalidatePath("/almacen/ciclico");
  return { ok: true };
}
