import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Rol } from "@/lib/auth/route-guard";

export interface SessionUser {
  id: string;
  email: string;
  nombre: string;
  rol: Rol;
  must_change_password: boolean;
  /** Portal sencillo (ej. Jose Ortiz): solo ve sus pagos avisados por la jefa. */
  sencillo: boolean;
}

/** Usuario activo con sesion valida; null si no. */
export async function getSessionUser(): Promise<SessionUser | null> {
  const supabase = await createClient();
  let { data } = await supabase.auth.getUser();
  if (!data.user) {
    // Un tropiezo de red con Auth no debe mandar al usuario al login: se reintenta una vez.
    await new Promise((r) => setTimeout(r, 300));
    ({ data } = await supabase.auth.getUser());
    if (!data.user) return null;
  }
  type P = { id: string; nombre: string; correo: string; rol: Rol; activo: boolean; must_change_password: boolean; portal_sencillo?: boolean };
  // Sin la actualizacion 0124 no existe portal_sencillo: se lee sin esa columna.
  let cols = "id, nombre, correo, rol, activo, must_change_password, portal_sencillo";
  const leer = async () => {
    const r = await supabase.from("profiles").select(cols).eq("id", data.user!.id).maybeSingle();
    if (r.error && /portal_sencillo/.test(r.error.message)) {
      cols = "id, nombre, correo, rol, activo, must_change_password";
      return supabase.from("profiles").select(cols).eq("id", data.user!.id).maybeSingle();
    }
    return r;
  };
  let { data: p0, error } = await leer();
  if (error) {
    await new Promise((r) => setTimeout(r, 300));
    ({ data: p0, error } = await leer());
  }
  const p = p0 as unknown as P | null;
  if (!p || !p.activo) return null;
  return {
    id: p.id,
    email: p.correo,
    nombre: p.nombre,
    rol: p.rol,
    must_change_password: p.must_change_password,
    sencillo: !!p.portal_sencillo && p.rol === "vendedor",
  };
}

/** Para paginas y acciones: exige sesion activa que ya cambio la contrasena temporal. */
export async function requireUser(): Promise<SessionUser> {
  const u = await getSessionUser();
  if (!u) redirect("/login");
  if (u.must_change_password) redirect("/cambiar-password");
  return u;
}

/** Exige comprador activo. Se usa antes de cualquier uso de service_role. */
export async function requireBuyer(): Promise<SessionUser> {
  const u = await requireUser();
  if (u.rol !== "comprador") throw new Error("No autorizado");
  return u;
}

/**
 * Paginas de compras para ver: el comprador, y la gerente en solo lectura (ve todo el portal).
 * Las acciones siguen exigiendo requireBuyer().
 */
export async function requireBuyerView(): Promise<SessionUser> {
  const u = await requireUser();
  if (u.rol !== "comprador" && u.rol !== "gerente") throw new Error("No autorizado");
  return u;
}
