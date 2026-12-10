import Link from "next/link";
import { notFound } from "next/navigation";
import { DateTime } from "luxon";
import { EnviarMinuta, FirmarMinuta } from "@/components/minutas/minuta-acciones";
import { MinutaDoc } from "@/components/minutas/minuta-doc";
import { MinutaForm, type MinutaDocOpcion, type MinutaUsuario } from "@/components/minutas/minuta-form";
import { Chip } from "@/components/ops-ui";
import { Alert, Card, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth/guards";
import { MINUTA_COLS, minutaEstado, type MinutaFirma, type MinutaRow } from "@/lib/minutas";
import { getBusinessSettings } from "@/lib/quotes/server";
import { createClient } from "@/lib/supabase/server";

export default async function MinutaDetalle({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ enviada?: string; editar?: string }> }) {
  const u = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const [{ data: m }, { data: fs }] = await Promise.all([
    supabase.from("minutas").select(MINUTA_COLS).eq("id", id).maybeSingle(),
    supabase.from("minuta_firmas").select("minuta_id, user_id, nombre, puesto, correo, firmada_at").eq("minuta_id", id).order("created_at"),
  ]);
  if (!m) notFound();
  const minuta = m as unknown as MinutaRow;
  const firmas = (fs ?? []) as MinutaFirma[];
  const mine = firmas.find((f) => f.user_id === u.id);
  const autor = minuta.created_by === u.id;
  const st = minutaEstado(minuta, firmas);
  const { data: docFirma } = minuta.documento_id
    ? await supabase.from("documentos").select("id, titulo, codigo, version").eq("id", minuta.documento_id).maybeSingle()
    : { data: null };

  if (autor && minuta.estado === "borrador" && sp.editar !== "0") {
    const cfg = await getBusinessSettings(supabase);
    const [{ data: us }, { data: docs }] = await Promise.all([
      supabase.rpc("minuta_usuarios"),
      supabase.from("documentos").select("id, titulo, codigo, version").eq("vigente", true).order("titulo").limit(1000),
    ]);
    return (
      <div className="space-y-4">
        <Link href="/minutas" className="text-sm text-slate-500 hover:text-slate-800">← Minutas</Link>
        <PageHeader title={`Minuta ${minuta.numero}`} subtitle="Borrador: puedes seguir editándola. Al enviarla a firmas ya no se puede cambiar." actions={<Link href={`/minutas/${id}?editar=0`} className="text-sm text-brand-700 underline">Ver como quedará</Link>} />
        <MinutaForm minuta={minuta} firmantes={firmas.map((f) => f.user_id)} usuarios={(us ?? []) as MinutaUsuario[]} yo={u.id} today={DateTime.now().setZone(cfg.timezone).toISODate()!} docs={(docs ?? []) as MinutaDocOpcion[]} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Link href="/minutas" className="text-sm text-slate-500 hover:text-slate-800">← Minutas</Link>
      <PageHeader
        title={minuta.tema}
        subtitle={<span className="flex flex-wrap items-center gap-2"><span className="font-mono">{minuta.numero}</span><Chip cls={st.cls}>{st.label}</Chip></span>}
        actions={
          <div className="flex flex-wrap gap-2">
            {autor && minuta.estado === "borrador" && <Link href={`/minutas/${id}`} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">Editar</Link>}
            <a href={`/imprimir/minuta/${id}`} target="_blank" rel="noreferrer" className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">Imprimir</a>
          </div>
        }
      />
      {sp.enviada && <Alert tone="success">Enviada a firmas. Cada persona recibió un aviso.</Alert>}
      {(docFirma || minuta.adjunto_path) && (
        <Card className="space-y-2 border-sky-200 bg-sky-50 p-4">
          <p className="text-sm font-semibold text-sky-900">📄 Documento para firmar de enterado</p>
          {docFirma && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-slate-800">{docFirma.titulo}{docFirma.codigo ? ` · ${docFirma.codigo}` : ""} · v{docFirma.version}</span>
              <a href={`/api/documentos/${docFirma.id}`} target="_blank" rel="noreferrer" className="rounded-full bg-brand-600 px-3 py-1.5 font-medium text-white hover:bg-brand-700">Ver PDF</a>
            </div>
          )}
          {minuta.adjunto_path && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-slate-800">{minuta.adjunto_nombre ?? "Documento"}</span>
              <a href={`/api/minutas/${id}/adjunto`} target="_blank" rel="noreferrer" className="rounded-full bg-brand-600 px-3 py-1.5 font-medium text-white hover:bg-brand-700">Ver PDF</a>
            </div>
          )}
        </Card>
      )}
      {mine && minuta.estado === "enviada" && !mine.firmada_at && (
        <Card className="flex flex-col gap-3 border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-amber-900">{docFirma || minuta.adjunto_path ? "Abre y lee el documento. Al firmar confirmas que lo leíste y te comprometes a cumplirlo." : "Revisa la minuta y fírmala de enterado."}</p>
          <FirmarMinuta id={id} />
        </Card>
      )}
      {autor && minuta.estado === "borrador" && (
        <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-slate-700">Es un borrador. Cuando esté lista, envíala para que la firmen.</p>
          <EnviarMinuta id={id} />
        </Card>
      )}
      <Card className="overflow-x-auto p-4 sm:p-6">
        <MinutaDoc m={minuta} firmas={firmas} />
      </Card>
    </div>
  );
}
