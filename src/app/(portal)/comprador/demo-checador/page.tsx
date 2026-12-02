import { ChecadorDemo, type UsuarioSistema } from "@/components/checador/demo";
import { PageHeader } from "@/components/ui";
import { requireRoles } from "@/lib/auth/sales";
import { ROL_LABEL } from "@/lib/ops/roles";
import { createClient } from "@/lib/supabase/server";

/** Demostracion del checador con reconocimiento de rostro (solo comprador). */
export default async function DemoChecador() {
  await requireRoles(["comprador"]);
  const supabase = await createClient();
  const { data } = await supabase.from("profiles").select("id, nombre, rol, activo").order("nombre");
  const usuarios: UsuarioSistema[] = ((data ?? []) as { id: string; nombre: string | null; rol: string; activo: boolean | null }[])
    .filter((u) => u.activo !== false && u.nombre)
    .map((u) => ({ id: u.id, nombre: u.nombre!, rol: ROL_LABEL[u.rol as keyof typeof ROL_LABEL] ?? u.rol }));
  return (
    <div className="space-y-4">
      <PageHeader title="Demo: Checador con rostro" subtitle="Registra el rostro de cada usuario una vez; en la entrada solo pican Checar y el sistema los reconoce y registra la hora." />
      <ChecadorDemo usuarios={usuarios} />
    </div>
  );
}
