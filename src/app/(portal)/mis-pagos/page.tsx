import Link from "next/link";
import { redirect } from "next/navigation";
import { DateTime } from "luxon";
import { MisPagos, type PagoListo, type PagoPendiente } from "@/components/sencillo/mis-pagos";
import { Card } from "@/components/ui";
import { almacenVentasActivo } from "@/lib/almacen-ventas";
import { requireUser } from "@/lib/auth/guards";
import { getBusinessSettings } from "@/lib/quotes/server";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
const VEN_PRUEBA = ["comprador", "jefe_ventas", "gerente", "ceo"];

/** Portal sencillo: solo los pagos que la jefa de ventas le avisó que son suyos. */
export default async function MisPagosPage({ searchParams }: { searchParams: Promise<{ como?: string }> }) {
  const u = await requireUser();
  const sp = await searchParams;
  const prueba = !u.sencillo;
  if (prueba && !VEN_PRUEBA.includes(u.rol)) redirect("/inicio");
  const supabase = await createClient();

  // Vista de prueba (comprador, jefa...): elige a quien ver.
  let quien = { id: u.id, nombre: u.nombre };
  let sencillos: { id: string; nombre: string }[] = [];
  if (prueba) {
    const r = await supabase.from("profiles").select("id, nombre").eq("portal_sencillo", true).eq("activo", true).order("nombre");
    if (r.error) {
      return <Card className="border-amber-200 bg-amber-50 text-sm text-amber-900">Falta correr la actualización 0124 en la base de datos.</Card>;
    }
    sencillos = (r.data ?? []) as { id: string; nombre: string }[];
    const elegido = sencillos.find((x) => x.id === sp.como) ?? sencillos[0];
    if (!elegido) {
      return <Card className="text-sm text-slate-600">Todavía nadie tiene el portal sencillo. Préndelo en <Link href="/comprador/usuarios" className="underline">Usuarios</Link>.</Card>;
    }
    quien = elegido;
  }

  const [pend, listos, cfg, almacen] = await Promise.all([
    supabase
      .from("conciliacion_movimientos")
      .select("id, fecha, monto, moneda, banco, descripcion, asignado_at")
      .eq("asignado_a", quien.id)
      .is("tomado_por", null)
      .or("previo.is.null,previo.eq.false")
      .order("fecha", { ascending: true })
      .limit(50),
    supabase
      .from("conciliacion_movimientos")
      .select("id, fecha, monto, moneda, banco, tomado_at, conciliacion_facturas(folio, venta_id)")
      .eq("vendedor_id", quien.id)
      .not("tomado_por", "is", null)
      .order("tomado_at", { ascending: false })
      .limit(8),
    getBusinessSettings(supabase),
    almacenVentasActivo(supabase),
  ]);
  if (pend.error) return <Card className="border-amber-200 bg-amber-50 text-sm text-amber-900">No se pudieron cargar los pagos: {pend.error.message}</Card>;

  return (
    <div className="space-y-5">
      {prueba && (
        <Card className="space-y-2 border-2 border-indigo-300 bg-indigo-50 p-3 text-sm text-indigo-950">
          <p><b>Vista de prueba:</b> así ve su pantalla {quien.nombre}. Aquí no se guarda nada.</p>
          {sencillos.length > 1 && (
            <p className="flex flex-wrap gap-2">
              {sencillos.map((x) => (
                <Link key={x.id} href={`/mis-pagos?como=${x.id}`} className={`rounded-full border px-3 py-1 font-semibold ${x.id === quien.id ? "border-indigo-700 bg-indigo-700 text-white" : "border-indigo-300 bg-white"}`}>{x.nombre}</Link>
              ))}
            </p>
          )}
        </Card>
      )}
      <MisPagos
        nombre={quien.nombre}
        pendientes={(pend.data ?? []).map((m) => ({ ...m, monto: Number(m.monto) })) as PagoPendiente[]}
        listos={((listos.data ?? []) as unknown as (Omit<PagoListo, "folios"> & { conciliacion_facturas: { folio: string }[] })[]).map((m) => ({ ...m, monto: Number(m.monto), folios: (m.conciliacion_facturas ?? []).map((f) => f.folio) }))}
        prueba={prueba}
        almacen={almacen}
        today={DateTime.now().setZone(cfg.timezone).toISODate()!}
      />
    </div>
  );
}
