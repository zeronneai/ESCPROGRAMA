import { EncabezadoApoyo } from "@/components/apoyo/encabezado";
import { EntregarFacturas, type FacturaDisponible } from "@/components/recepcion/entregar";
import { EntregasHistorial } from "@/components/recepcion/historial";
import { Card, StatCard } from "@/components/ui";
import { requireApoyo } from "@/lib/apoyo";
import { cargarEntregas } from "@/lib/recepcion";
import { createAdminClient } from "@/lib/supabase/admin";
import { fmtMonedas, porMoneda } from "@/lib/ventas";

export const dynamic = "force-dynamic";

/** Entregar a finanzas las facturas cobradas de otro vendedor (ej. Jose Ortiz). */
export default async function EntregarApoyo({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { quien, supabase } = await requireApoyo(id);
  const admin = createAdminClient();
  const [{ data: ventas }, hist, { data: recs }, { data: yaOtros }] = await Promise.all([
    admin.from("ventas").select("id, factura, fecha, fecha_cobro, monto, moneda, anterior, customers(nombre)").eq("vendedor_id", id).eq("tipo", "venta").is("cancelada_at", null).gte("porcentaje_cobrado", 100).not("factura", "is", null).order("fecha", { ascending: false }).limit(2000),
    cargarEntregas(admin, id),
    admin.from("factura_recepcion").select("venta_id, estado").eq("vendedor_id", id).limit(5000),
    supabase.rpc("recepcion_folios_ya_entregados"),
  ]);
  const normF = (f: string) => f.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const entregadosOtros = new Set(((yaOtros ?? []) as string[]).map(String));
  const vivas = new Set((recs ?? []).filter((r) => r.estado !== "rechazada").map((r) => r.venta_id as string));
  const rechazadas = new Set((recs ?? []).filter((r) => r.estado === "rechazada").map((r) => r.venta_id as string));
  type V = { id: string; factura: string; fecha: string; fecha_cobro: string | null; monto: string | null; moneda: string; anterior?: boolean; customers: { nombre: string } | null };
  const disponibles: FacturaDisponible[] = ((ventas ?? []) as unknown as V[])
    .filter((v) => !vivas.has(v.id) && !entregadosOtros.has(normF(v.factura)))
    .map((v) => ({ id: v.id, factura: v.factura, cliente: v.customers?.nombre ?? "Cliente", fecha: v.fecha.slice(0, 10), fecha_cobro: v.fecha_cobro, monto: Number(v.monto ?? 0), moneda: v.moneda, rechazada: rechazadas.has(v.id), anterior: !!v.anterior }));
  const enRevision = (recs ?? []).filter((r) => r.estado === "por_revisar").length;
  return (
    <div className="space-y-4">
      <EncabezadoApoyo id={id} nombre={quien.nombre} activo="entregar" texto={`Elige las facturas pagadas de ${quien.nombre} que traes y con qué pago se cobró cada una. La entrega queda a su nombre.`} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatCard label="Pagadas sin entregar" value={disponibles.length} hint={fmtMonedas(porMoneda(disponibles, (d) => d.monto))} />
        <StatCard label="En revisión" value={enRevision} tone={enRevision ? "amber" : "default"} />
        <StatCard label="Rechazadas" value={disponibles.filter((d) => d.rechazada).length} tone={disponibles.some((d) => d.rechazada) ? "red" : "default"} hint="Vuélvelas a entregar" />
      </div>
      {hist.error ? <Card className="border-amber-200 bg-amber-50 text-sm text-amber-900">No se pudieron cargar las entregas.</Card> : <EntregarFacturas facturas={disponibles} vendedor={id} />}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Entregas de {quien.nombre} a finanzas</h2>
        <EntregasHistorial entregas={hist.entregas} modo="lectura" />
      </section>
    </div>
  );
}
