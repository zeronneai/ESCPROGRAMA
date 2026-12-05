import Link from "next/link";
import { GafeteCard, type Gafete } from "@/components/checador/gafetes";
import { Card, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth/guards";
import { ROL_LABEL } from "@/lib/ops/roles";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Mi gafete: con mi QR unico para el checador. */
export default async function MiGafete() {
  const u = await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("mi_gafete");
  if (error) return <Card className="border-amber-200 bg-amber-50 text-sm text-amber-900">Falta correr la actualización 0126 en la base de datos.</Card>;
  const d = data as { id: string; nombre: string; rol: keyof typeof ROL_LABEL; puesto?: string | null; token: string; rostro: boolean; foto?: string | null; datos?: Record<string, string> | null };
  const g: Gafete = { id: d.id, nombre: d.nombre, puesto: d.puesto ?? ROL_LABEL[d.rol] ?? d.rol, token: d.token, rostro: d.rostro, foto: d.foto ?? null, datos: d.datos ?? null };
  return (
    <div className="space-y-5">
      <PageHeader title="Mi gafete" subtitle="Tu código QR es único: con él checas tu entrada y salida. Sube tu foto y llena tus datos; el gafete impreso te lo entrega Compras." />
      <div className="space-y-6">
        <GafeteCard g={g} grande editable conDatos imprimible={u.rol === "comprador"} />
        <Card className="space-y-2 text-sm text-slate-700">
          <p className="font-semibold text-slate-900">Tu foto</p>
          <p>Pica <b>“Subir foto”</b>: en el celular puedes tomarte una selfie ahí mismo. Que se vea tu cara de frente, con buena luz y fondo liso. Se recorta cuadrada sola.</p>
          <p className="pt-2 font-semibold text-slate-900">Cómo checar</p>
          <p>1. En el checador de la entrada pica <b>“Con gafete”</b> y enseña el QR a la cámara.</p>
          <p>2. La primera vez, después de checar con el gafete, te ofrece <b>registrar tu rostro</b>. Así, si un día lo olvidas, picas <b>“Con rostro”</b>.</p>
          <p>3. La primera checada del día es tu entrada y la siguiente tu salida.</p>
          <p className="pt-1 text-xs text-slate-500">{g.rostro ? "✓ Ya tienes tu rostro registrado." : "Todavía no registras tu rostro."}{u.rol === "comprador" && <> · <Link href="/gafetes" className="font-semibold text-brand-700 underline">Ver todos los gafetes</Link></>}</p>
        </Card>
      </div>
    </div>
  );
}
