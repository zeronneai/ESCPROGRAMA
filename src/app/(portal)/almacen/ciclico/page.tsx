import Link from "next/link";
import { redirect } from "next/navigation";
import { InventarioCiclico, type ArticuloAbc, type Ciclo, type Conteo, type Guardado } from "@/components/almacen/ciclico";
import { Card, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
const VEN = ["almacen", "supervisor_almacen", "gerente", "ceo", "comprador"];

export default async function Ciclico({ searchParams }: { searchParams: Promise<{ como?: string }> }) {
  const u = await requireUser();
  const sp = await searchParams;
  if (!VEN.includes(u.rol)) redirect("/inicio");
  const supabase = await createClient();
  const [art, cla, cic, gua] = await Promise.all([
    supabase.from("inv_abc").select("clave, nombre, um, clase, rango, grupo, existencia").order("grupo").order("nombre"),
    supabase.from("inv_abc_clases").select("clase, plazo_dias, frecuencia").order("clase"),
    supabase.from("inv_ciclos").select("id, clase, iniciado_at, limite_at, cerrado_at").order("iniciado_at", { ascending: false }).limit(60),
    supabase.from("inv_ciclo_guardados").select("id, guardado_at, guardado_nombre, renglones").order("guardado_at", { ascending: false }).limit(40),
  ]);
  const error = art.error ?? cla.error ?? cic.error;
  if (error) {
    return (
      <div className="space-y-4">
        <PageHeader title="Inventario cíclico" />
        <Card className="border-amber-200 bg-amber-50 text-sm text-amber-900">Falta correr la actualización 0123 en la base de datos ({error.message}).</Card>
      </div>
    );
  }
  const ciclos = (cic.data ?? []) as Ciclo[];
  // Los conteos de los ciclos abiertos y del ultimo cerrado de cada clase (para consultarlo/descargarlo).
  const ids = ["A", "B", "C"].flatMap((k) => {
    const de = ciclos.filter((c) => c.clase === k);
    const ab = de.find((c) => !c.cerrado_at);
    const ce = de.find((c) => c.cerrado_at);
    return [ab?.id, ce?.id].filter(Boolean) as string[];
  });
  const con = ids.length
    ? await supabase.from("inv_ciclo_conteos").select("id, ciclo_id, clave, columnas, total, nota, guardado_id").in("ciclo_id", ids).order("id", { ascending: false }).range(0, 9999)
    : { data: [] };
  const fechas = new Map(((gua.data ?? []) as Guardado[]).map((g) => [g.id, g.guardado_at]));
  const faltan = [...new Set(((con.data ?? []) as Conteo[]).map((c) => c.guardado_id).filter((g) => !fechas.has(g)))];
  if (faltan.length) {
    const { data } = await supabase.from("inv_ciclo_guardados").select("id, guardado_at").in("id", faltan);
    for (const g of data ?? []) fechas.set(g.id, g.guardado_at);
  }
  const conteos = ((con.data ?? []) as Conteo[]).map((c) => ({ ...c, columnas: (c.columnas ?? []).map(Number), total: Number(c.total), guardado_at: fechas.get(c.guardado_id) ?? null }));
  const alm = u.rol === "almacen" || u.rol === "supervisor_almacen";
  // Comprador, gerente o CEO: "Ver como almacén" muestra la misma pantalla que Miguel (sin guardar).
  const prueba = !alm && sp.como === "almacen";
  return (
    <div className="space-y-5">
      <PageHeader
        title="Inventario cíclico ABC"
        subtitle="Cuenta por clase. Puedes ir contando por partes en varias columnas y se suman. Lo que guardas queda con fecha y hora para compararlo con Microsip; no cambia el inventario del sistema."
        actions={alm ? undefined : (
          <Link href={prueba ? "/almacen/ciclico" : "/almacen/ciclico?como=almacen"} className={`rounded-md border px-3 py-2 text-sm font-semibold ${prueba ? "border-indigo-700 bg-indigo-700 text-white" : "border-slate-300 text-slate-700 hover:bg-slate-50"}`}>
            {prueba ? "← Volver a mi vista" : "👁 Ver como almacén"}
          </Link>
        )}
      />
      {prueba && <Card className="border-2 border-indigo-300 bg-indigo-50 p-3 text-sm text-indigo-950"><b>Vista de prueba:</b> así lo ve almacén (sin la existencia del sistema). Puedes escribir para probar, pero aquí no se guarda nada.</Card>}
      <InventarioCiclico
        articulos={((art.data ?? []) as ArticuloAbc[]).map((a) => ({ ...a, existencia: a.existencia == null ? null : Number(a.existencia) }))}
        clases={(cla.data ?? []) as { clase: "A" | "B" | "C"; plazo_dias: number; frecuencia: string }[]}
        ciclos={ciclos}
        conteos={conteos}
        guardados={(gua.data ?? []) as Guardado[]}
        captura={alm || prueba}
        verSistema={!alm && !prueba}
        prueba={prueba}
      />
    </div>
  );
}
