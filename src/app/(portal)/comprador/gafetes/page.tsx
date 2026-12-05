import Link from "next/link";
import { redirect } from "next/navigation";
import { GafeteCard, GafeteInstitucional, ImprimirTodos, type Gafete } from "@/components/checador/gafetes";
import { Card, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth/guards";
import { ROL_LABEL } from "@/lib/ops/roles";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
const hora = (s: string) => new Date(s).toLocaleString("es-MX", { timeZone: "America/Chihuahua", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Gafetes de todos (comprador) y las checadas. */
export default async function Gafetes() {
  const u = await requireUser();
  if (u.rol !== "comprador") redirect("/gafete");
  const supabase = await createClient();
  const [g, reg] = await Promise.all([
    supabase.rpc("gafetes_todos"),
    supabase.from("checador_registros").select("id, profile_id, tipo, metodo, at, distancia, profiles(nombre)").order("at", { ascending: false }).limit(60),
  ]);
  if (g.error) return <Card className="border-amber-200 bg-amber-50 text-sm text-amber-900">Falta correr la actualización 0126 en la base de datos.</Card>;
  const gafetes: Gafete[] = ((g.data ?? []) as { id: string; nombre: string; rol: keyof typeof ROL_LABEL; token: string; rostro: boolean; foto: string | null; datos: Record<string, string> | null }[]).map((x) => ({ ...x, puesto: ROL_LABEL[x.rol] ?? x.rol }));
  const registros = (reg.data ?? []) as unknown as { id: number; tipo: string; metodo: string; at: string; profiles: { nombre: string } | null }[];
  return (
    <div className="space-y-5">
      <PageHeader
        title="Gafetes y checador"
        subtitle="Cada gafete trae el QR único de la persona. Descárgalos en PNG para mandarlos a imprimir o imprímelos aquí en tamaño credencial (54 × 86 mm)."
        actions={<div className="flex flex-wrap gap-2"><Link href="/pantalla/checador" target="_blank" className="rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Abrir checador ↗</Link><ImprimirTodos gafetes={gafetes} /></div>}
      />
      <Card className="border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
        <b>Fotos:</b> cada quien sube la suya en “Mi gafete”, o tú la subes aquí con “Subir foto”. Mientras no haya foto sale una silueta. Abre el checador en un celular o tableta (es una página sin contraseña, como la de las metas), checa con tu gafete y registra tu rostro.
      </Card>
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Gafete personal (frente y vuelta)</h2>
      <p className="-mt-3 text-xs text-slate-500">Pica un gafete para voltearlo. ⚠ = todavía no llena su contacto de emergencia (lo llena cada quien en “Mi gafete”, o tú con “Datos de la vuelta”).</p>
      <div className="flex flex-wrap gap-5">
        {gafetes.map((x) => <GafeteCard key={x.id} g={x} editable />)}
      </div>
      <Card className="space-y-3 p-4">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Gafete institucional (igual para todos)</h2>
        <GafeteInstitucional personas={gafetes.length} />
      </Card>
      <Card className="space-y-3 p-4">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Fondo de pantalla</h2>
        <p className="text-sm text-slate-600">Para las computadoras y celulares: política de calidad y objetivos generales (con la misión y los valores abajo). Descárgalo y ponlo como fondo.</p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/fondos/fondo-esc-escritorio.jpg" alt="Fondo de pantalla ESC" className="w-full max-w-3xl rounded-xl ring-1 ring-slate-200" />
        <div className="flex flex-wrap gap-2 text-sm">
          <a href="/fondos/fondo-esc-escritorio.jpg" download className="rounded-md bg-brand-600 px-3 py-2 font-semibold text-white hover:bg-brand-700">⬇ Escritorio (4K)</a>
          <a href="/fondos/fondo-esc-celular.jpg" download className="rounded-md border border-slate-300 px-3 py-2 font-semibold text-slate-700 hover:bg-slate-50">⬇ Celular</a>
        </div>
      </Card>
      <Card className="p-4">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">Checadas</h2>
        {registros.length === 0 ? <p className="text-sm text-slate-500">Todavía nadie checa.</p> : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Quién</th><th>Fecha y hora</th><th>Tipo</th><th>Cómo</th></tr></thead>
            <tbody>
              {registros.map((r) => (
                <tr key={r.id} className="border-t border-slate-100">
                  <td className="py-1.5 font-semibold text-slate-900">{r.profiles?.nombre ?? "-"}</td>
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
