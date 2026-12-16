import { EncabezadoApoyo } from "@/components/apoyo/encabezado";
import { Card } from "@/components/ui";
import { requireApoyo } from "@/lib/apoyo";
import { createAdminClient } from "@/lib/supabase/admin";
import { money } from "@/lib/ventas";

export const dynamic = "force-dynamic";

type V = { id: string; factura: string | null; fecha: string; monto: string | null; moneda: "MXN" | "USD"; porcentaje_cobrado: string | number; anterior?: boolean; customers: { nombre: string } | null };

/** Bitacora de otro vendedor (ej. Berenice lleva la de Jose Ortiz): sus facturas y en que van. */
export default async function BitacoraApoyo({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { quien } = await requireApoyo(id);
  // Se lee con permisos del servidor solo lo de este vendedor: su bitacora no se mezcla con la propia.
  const admin = createAdminClient();
  const [{ data: ventas }, { data: recs }] = await Promise.all([
    admin.from("ventas").select("id, factura, fecha, monto, moneda, porcentaje_cobrado, anterior, customers(nombre)").eq("vendedor_id", id).eq("tipo", "venta").is("cancelada_at", null).not("factura", "is", null).order("fecha", { ascending: false }).limit(200),
    admin.from("factura_recepcion").select("venta_id, estado").eq("vendedor_id", id).limit(5000),
  ]);
  const estado = new Map<string, string>();
  for (const r of recs ?? []) if (r.estado !== "rechazada" || !estado.has(r.venta_id as string)) estado.set(r.venta_id as string, r.estado as string);
  const lista = (ventas ?? []) as unknown as V[];
  const etiqueta = (v: V) => {
    const e = estado.get(v.id);
    if (e === "recibida") return ["Entregada a finanzas ✓", "bg-green-100 text-green-800"];
    if (e === "por_revisar") return ["Entregada, en revisión", "bg-sky-100 text-sky-800"];
    if (e === "rechazada") return ["Rechazada: volver a entregar", "bg-red-100 text-red-800"];
    if (Number(v.porcentaje_cobrado) >= 100) return ["Pagada: falta entregar", "bg-amber-100 text-amber-900"];
    return ["Sin pagar", "bg-slate-100 text-slate-700"];
  };
  return (
    <div className="space-y-4">
      <EncabezadoApoyo id={id} nombre={quien.nombre} activo="" texto={`Aquí subes las facturas de ${quien.nombre}, identificas sus pagos y le entregas sus facturas a finanzas. Todo queda a su nombre.`} />
      {lista.length === 0 ? (
        <Card className="text-sm text-slate-600">Todavía no hay facturas en la bitácora de {quien.nombre}. Súbelas en «Subir factura».</Card>
      ) : (
        <Card className="divide-y divide-slate-100 p-0">
          {lista.map((v) => {
            const [txt, cls] = etiqueta(v);
            return (
              <div key={v.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">{v.factura}<span className="ml-2 font-normal text-slate-600">{v.customers?.nombre ?? ""}</span></p>
                  <p className="text-xs text-slate-500">{v.fecha.slice(0, 10)}{v.anterior ? " · antes de noviembre" : ""}</p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-medium">{money(Number(v.monto ?? 0), v.moneda)}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${cls}`}>{txt}</span>
                </div>
              </div>
            );
          })}
        </Card>
      )}
    </div>
  );
}
