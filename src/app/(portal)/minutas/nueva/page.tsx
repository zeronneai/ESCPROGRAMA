import Link from "next/link";
import { DateTime } from "luxon";
import { MinutaForm, type MinutaDocOpcion, type MinutaInicial, type MinutaUsuario } from "@/components/minutas/minuta-form";
import { PageHeader } from "@/components/ui";
import { requireRoles } from "@/lib/auth/sales";
import { MINUTA_CREATORS } from "@/lib/ops/roles";
import { getBusinessSettings } from "@/lib/quotes/server";
import { createClient } from "@/lib/supabase/server";

export default async function NuevaMinuta({ searchParams }: { searchParams: Promise<{ documento?: string }> }) {
  const u = await requireRoles(MINUTA_CREATORS);
  const sp = await searchParams;
  const supabase = await createClient();
  const cfg = await getBusinessSettings(supabase);
  const [{ data }, { data: docs }] = await Promise.all([
    supabase.rpc("minuta_usuarios"),
    supabase.from("documentos").select("id, titulo, codigo, version").eq("vigente", true).order("titulo").limit(1000),
  ]);
  const lista = (docs ?? []) as MinutaDocOpcion[];
  // Desde Documentos ("Pedir firmas"): la minuta ya trae el documento y el punto de lectura y firma.
  const d = sp.documento && /^[0-9a-f-]{36}$/i.test(sp.documento) ? lista.find((x) => x.id === sp.documento) : undefined;
  const nombreDoc = d ? `${d.titulo}${d.codigo ? ` (${d.codigo} v${d.version})` : ` (v${d.version})`}` : "";
  const inicial: MinutaInicial | undefined = d
    ? {
        tema: `Lectura y firma: ${d.titulo}`.slice(0, 200),
        documento_id: d.id,
        puntos: [{ tema: `Lectura y aceptación de ${nombreDoc}`.slice(0, 200), explicacion: `Se da a conocer ${nombreDoc}. Al firmar esta minuta, cada persona confirma que lo leyó, lo entendió y se compromete a cumplirlo.`, actividad: "Leer el documento y firmar de enterado.", aplica: "Todo el personal", fecha: "" }],
      }
    : undefined;
  return (
    <div className="space-y-4">
      <Link href="/minutas" className="text-sm text-slate-500 hover:text-slate-800">← Minutas</Link>
      <PageHeader title="Nueva minuta" subtitle={d ? "Minuta para que firmen de enterado el documento. Elige quién firma y envíala." : "Formato de minuta de reunión: datos de la junta, puntos tratados, compromisos y quién firma."} />
      <MinutaForm minuta={null} firmantes={[]} usuarios={(data ?? []) as MinutaUsuario[]} yo={u.id} today={DateTime.now().setZone(cfg.timezone).toISODate()!} docs={lista} inicial={inicial} />
    </div>
  );
}
