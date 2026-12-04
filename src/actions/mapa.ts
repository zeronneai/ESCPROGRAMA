"use server";

import { requireUser } from "@/lib/auth/guards";
import { completarMapa } from "@/lib/mapa-server";
import { createClient } from "@/lib/supabase/server";

const VEN = ["jefe_ventas", "gerente", "coordinador_iso", "comprador", "ceo"];

/** Resumen de ventas: ubica e investiga unos cuantos clientes que falten. Se llama en vueltas hasta terminar. */
export async function completarMapaAction(): Promise<{ ok: true; hechos: number; quedan: number } | { ok: false; error: string }> {
  const u = await requireUser();
  if (!VEN.includes(u.rol)) return { ok: false, error: "Sin permiso" };
  const supabase = await createClient();
  const hechos = await completarMapa(supabase, 4);
  const { data, error } = await supabase.rpc("mapa_pendientes", { p_limit: 50, p_id: null });
  if (error) return { ok: false, error: /mapa_pendientes/.test(error.message) ? "Falta correr la actualización 0125." : error.message };
  return { ok: true, hechos, quedan: data?.length ?? 0 };
}

