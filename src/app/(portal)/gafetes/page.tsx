import Link from "next/link";
import { redirect } from "next/navigation";
import { AgregarSinPortal, GafeteCard, GafeteInstitucional, ImprimirTodos, ImprimirVueltas, type Gafete } from "@/components/checador/gafetes";
import { Card, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth/guards";
import { PUESTOS_ALMACEN, PUESTOS_OFICIALES } from "@/lib/organigrama";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
const VEN = ["comprador", "gerente", "ceo", "supervisor_almacen"];
const hora = (s: string) => new Date(s).toLocaleString("es-MX", { timeZone: "America/Chihuahua", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/**
 * Gafetes. Comprador: todos, los imprime, el institucional y los fondos. Gerente: todos (puestos y datos).
 * Supervisor de almacen: su gente (con y sin portal); da de alta a los que no tienen portal.
 */
export default async function Gafetes() {
  const u = await requireUser();
  if (!VEN.includes(u.rol)) redirect("/gafete");
  const comprador = u.rol === "comprador";
  const sup = u.rol === "supervisor_almacen";
  const supabase = await createClient();
  const [g, reg] = await Promise.all([
    supabase.rpc("gafetes_personas"),
    supabase.from("checador_registros").select("id, tipo, metodo, at, profile_id, empleado_id").order("at", { ascending: false }).limit(60),
  ]);
  if (g.error) return <Card className="border-amber-200 bg-amber-50 text-sm text-amber-900">Falta correr la actualización 0129 en la base de datos.</Card>;
  const gafetes = (g.data ?? []) as Gafete[];
  const registros = (reg.data ?? []) as { id: number; tipo: string; metodo: string; at: string; profile_id: string | null; empleado_id: string | null }[];
  const nombreDe = new Map(gafetes.map((x) => [x.id, x.nombre]));
  const sinFoto = gafetes.filter((x) => !x.foto || !x.datos?.emergencia_telefono);
  const sinIngreso = gafetes.filter((x) => x.sin_portal && x.falta_ingreso);
  const opciones = sup ? PUESTOS_ALMACEN : PUESTOS_OFICIALES;
  return (
    <div className="space-y-5">
      <PageHeader
        title={sup ? "Gafetes de mi equipo" : "Gafetes y checador"}
        subtitle={comprador ? "Cada gafete trae el QR único de la persona. Descárgalos en PNG para mandarlos a imprimir o imprímelos aquí en tamaño credencial (54 × 86 mm)." : "Sube la foto y llena los datos de cada quien. El gafete impreso lo entrega Compras."}
        actions={comprador ? <div className="flex flex-wrap gap-2"><Link href="/pantalla/checador" target="_blank" className="rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Abrir checador ↗</Link><ImprimirVueltas gafetes={gafetes} /><ImprimirTodos gafetes={gafetes} /></div> : undefined}
      />
      {sinFoto.length > 0 && (
        <Card className="border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <b>Faltan datos del gafete de {sinFoto.length}:</b> {sinFoto.slice(0, 8).map((x) => x.nombre.split(" ").slice(0, 2).join(" ")).join(", ")}{sinFoto.length > 8 ? "…" : ""}. Sin foto o sin contacto de emergencia (⚠).
        </Card>
      )}
      {sinIngreso.length > 0 && (
        <Card className="border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
          <b>{sinIngreso.length} sin portal sin fecha de ingreso en Vacaciones:</b> {sinIngreso.slice(0, 8).map((x) => x.nombre).join(", ")}.{" "}
          {u.rol === "gerente" ? <Link href="/rrhh/gerencia?tab=colaboradores" className="font-semibold underline">Capturarla</Link> : "Le sale a la gerente para que la capture."}
        </Card>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <AgregarSinPortal puestos={opciones} />
        <span className="text-xs text-slate-500">Para quien no tiene usuario del portal (ej. auxiliares de almacén o choferes). Tiene su gafete con QR y checa igual que todos.</span>
      </div>
      <p className="text-xs text-slate-500">Pica un gafete para voltearlo. ⚠ = todavía no tiene contacto de emergencia. 🙂 = ya registró su rostro en el checador.</p>
      <div className="flex flex-wrap gap-5">
        {gafetes.map((x) => <GafeteCard key={x.id} g={x} editable imprimible={comprador} puestos={opciones} />)}
      </div>
      {gafetes.length === 0 && <Card className="text-sm text-slate-500">Todavía no hay nadie aquí.</Card>}
      {(comprador || u.rol === "gerente") && (
        <>
          <Card className="space-y-3 p-4">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Gafete institucional (igual para todos)</h2>
            <GafeteInstitucional personas={gafetes.length} soloVer={!comprador} />
          </Card>
          <Card className="space-y-3 p-4">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Fondo de pantalla</h2>
            <p className="text-sm text-slate-600">Para las computadoras y celulares: política de calidad y objetivos generales (con la misión y los valores abajo). Descárgalo y ponlo como fondo.</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/fondos/fondo-esc-escritorio.jpg" alt="Fondo de pantalla ESC" className="w-full max-w-3xl rounded-xl ring-1 ring-slate-200" />
            {comprador && <div className="flex flex-wrap gap-2 text-sm">
              <a href="/fondos/fondo-esc-escritorio.jpg" download className="rounded-md bg-brand-600 px-3 py-2 font-semibold text-white hover:bg-brand-700">⬇ Escritorio (4K)</a>
              <a href="/fondos/fondo-esc-celular.jpg" download className="rounded-md border border-slate-300 px-3 py-2 font-semibold text-slate-700 hover:bg-slate-50">⬇ Celular</a>
            </div>}
          </Card>
        </>
      )}
      <Card className="p-4">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">Checadas</h2>
        {registros.length === 0 ? <p className="text-sm text-slate-500">Todavía nadie checa.</p> : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Quién</th><th>Fecha y hora</th><th>Tipo</th><th>Cómo</th></tr></thead>
            <tbody>
              {registros.map((r) => (
                <tr key={r.id} className="border-t border-slate-100">
                  <td className="py-1.5 font-semibold text-slate-900">{nombreDe.get(r.profile_id ?? r.empleado_id ?? "") ?? "-"}</td>
                  <td className="tabular-nums text-slate-700">{hora(r.at)}</td>
                  <td><span className={`rounded-full px-2 py-0.5 text-xs font-bold ${r.tipo === "entrada" ? "bg-green-100 text-green-800" : "bg-slate-200 text-slate-700"}`}>{r.tipo === "entrada" ? "Entrada" : "Salida"}</span></td>
                  <td className="text-slate-600">{r.metodo === "qr" ? "Gafete (QR)" : "Rostro"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
