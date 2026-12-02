import Link from "next/link";
import { notFound } from "next/navigation";
import { AbonosRecepcion } from "@/components/recepcion/abonos";
import { EntregasHistorial } from "@/components/recepcion/historial";
import { Card, PageHeader } from "@/components/ui";
import { requireRoles } from "@/lib/auth/sales";
import { cargarAbonos, cargarEntregas } from "@/lib/recepcion";
import { createClient } from "@/lib/supabase/server";

/** Recepcion de facturas de un vendedor: buscar por folio, palomear recibida o rechazar, anotar. */
export default async function RecepcionVendedor({ params }: { params: Promise<{ id: string }> }) {
  const u = await requireRoles(["aux_finanzas", "supervisor_finanzas", "jefe_ventas", "gerente", "ceo", "comprador"]);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const [{ data: vends }, { entregas, error }, ab] = await Promise.all([supabase.rpc("finanzas_vendedores"), cargarEntregas(supabase, id, 120), cargarAbonos(supabase, id)]);
  const v = ((vends ?? []) as { id: string; nombre: string }[]).find((x) => x.id === id);
  const finanzas = u.rol === "aux_finanzas" || u.rol === "supervisor_finanzas" || u.rol === "comprador";
  return (
    <div className="space-y-4">
      <Link href="/finanzas/recepcion" className="text-sm text-slate-500 hover:text-slate-800">← Vendedores</Link>
      <PageHeader
        title={v?.nombre ?? "Vendedor"}
        subtitle={finanzas ? "Escribe el folio de cada factura física para encontrarla y palomea Recibida. Si una no vino, recházala con el motivo. Si trajo una que no está, déjalo como anotación." : "Solo lectura."}
      />
      {error && <Card className="border-amber-200 bg-amber-50 text-sm text-amber-900">No se pudo cargar: {error}</Card>}
      <AbonosRecepcion abonos={ab.abonos} falta={ab.falta} modo={finanzas ? "finanzas" : "lectura"} />
      {(ab.abonos.length > 0 || finanzas) && !ab.falta && <h2 className="pt-2 text-base font-semibold text-slate-900">Recepción de facturas</h2>}
      <EntregasHistorial entregas={entregas} modo={finanzas ? "finanzas" : "lectura"} />
    </div>
  );
}
