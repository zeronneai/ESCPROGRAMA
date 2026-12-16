import { DateTime } from "luxon";
import { EncabezadoApoyo } from "@/components/apoyo/encabezado";
import { ListaConciliacion } from "@/components/finanzas/lista-conciliacion";
import { Card } from "@/components/ui";
import { requireApoyo } from "@/lib/apoyo";
import { almacenVentasActivo } from "@/lib/almacen-ventas";
import { cargarMovimientos } from "@/lib/conciliaciones";
import { getBusinessSettings } from "@/lib/quotes/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Identificar los pagos de otro vendedor (ej. Jose Ortiz) en los estados de cuenta. */
export default async function PagosApoyo({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { quien, supabase } = await requireApoyo(id);
  // Con permisos del servidor para ver las fechas de sus facturas (su bitacora no es visible para quien apoya).
  const [{ movs, error }, cfg, almacen] = await Promise.all([cargarMovimientos(createAdminClient()), getBusinessSettings(supabase), almacenVentasActivo(supabase)]);
  return (
    <div className="space-y-4">
      <EncabezadoApoyo id={id} nombre={quien.nombre} activo="pagos" texto={`Busca los pagos de los clientes de ${quien.nombre} (por nombre, folio o monto), dale «Identificar», pon los folios y «Revisar facturas». Quedan a su nombre.`} />
      {error && <Card className="border-amber-200 bg-amber-50 text-sm text-amber-900">No se pudieron cargar los pagos.</Card>}
      <ListaConciliacion movs={movs} modo="apoyo" uid={id} vendedores={[quien]} today={DateTime.now().setZone(cfg.timezone).toISODate()!} almacen={almacen} />
    </div>
  );
}
