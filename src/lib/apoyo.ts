import "server-only";
import { notFound } from "next/navigation";
import { requireRoles } from "@/lib/auth/sales";
import { createClient } from "@/lib/supabase/server";

export type Apoyado = { id: string; nombre: string };

/** Vendedores cuya bitacora lleva el usuario actual (ej. Berenice lleva la de Jose Ortiz). */
export async function misApoyos(supabase: Awaited<ReturnType<typeof createClient>>): Promise<Apoyado[]> {
  const { data, error } = await supabase.rpc("mis_apoyos");
  if (error) return [];
  return (data ?? []) as Apoyado[];
}

/** Para las pantallas /apoyo/[id]: el usuario debe llevar la bitacora de ese vendedor. */
export async function requireApoyo(id: string) {
  const u = await requireRoles(["vendedor", "jefe_ventas"]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const quien = (await misApoyos(supabase)).find((x) => x.id === id);
  if (!quien) notFound();
  return { u, quien, supabase };
}

/** Accion de servidor: ¿el usuario actual lleva la bitacora de este vendedor? */
export async function apoyaA(supabase: Awaited<ReturnType<typeof createClient>>, vendedorId: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(vendedorId)) return false;
  const { data, error } = await supabase.rpc("apoya_a", { p_vendedor: vendedorId });
  return !error && data === true;
}
