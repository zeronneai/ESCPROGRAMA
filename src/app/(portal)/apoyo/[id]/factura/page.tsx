import { DateTime } from "luxon";
import { EncabezadoApoyo } from "@/components/apoyo/encabezado";
import { FacturaForm } from "@/components/almacen/factura-form";
import { requireApoyo } from "@/lib/apoyo";
import { almacenVentasActivo } from "@/lib/almacen-ventas";
import { getBusinessSettings } from "@/lib/quotes/server";

/** Subir una factura a la bitacora de otro vendedor (ej. Jose Ortiz). */
export default async function FacturaApoyo({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { quien, supabase } = await requireApoyo(id);
  const [cfg, almacen] = await Promise.all([getBusinessSettings(supabase), almacenVentasActivo(supabase)]);
  return (
    <div className="space-y-4">
      <EncabezadoApoyo id={id} nombre={quien.nombre} activo="factura" texto={`Sube el PDF de la factura: se registra la venta a nombre de ${quien.nombre}. Si ya estaba pagada en Conciliaciones, se liga sola.`} />
      <FacturaForm por={quien} modo="venta" almacen={almacen} sencillo volverA={`/apoyo/${id}`} today={DateTime.now().setZone(cfg.timezone).toISODate()!} />
    </div>
  );
}
