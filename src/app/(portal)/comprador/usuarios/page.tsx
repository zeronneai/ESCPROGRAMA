import { requireBuyerView } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { UsersPanel, type UserRow } from "./users-panel";

export default async function UsuariosPage() {
  const me = await requireBuyerView();
  const supabase = await createClient();
  const leer = (cols: string) => supabase.from("profiles").select(cols).order("created_at", { ascending: false });
  const base = "id, nombre, correo, rol, activo, must_change_password, last_login_at, created_at";
  let r = await leer(`${base}, portal_sencillo`);
  // Sin la actualizacion 0124 no existe portal_sencillo.
  if (r.error) r = await leer(base);
  const data = r.data as unknown as UserRow[] | null;
  // Quien lleva la bitacora de cada vendedor (sin la 0144 no existe la tabla).
  const { data: aps } = await supabase.from("vendedor_apoyos").select("vendedor_id, ayudante_id");
  const apoyos = Object.fromEntries(((aps ?? []) as { vendedor_id: string; ayudante_id: string }[]).map((a) => [a.vendedor_id, a.ayudante_id]));
  return <UsersPanel users={(data ?? []) as UserRow[]} meId={me.id} apoyos={apoyos} />;
}
