import { DateTime } from "luxon";
import { MINUTA_CREATORS } from "@/lib/ops/roles";
import { DocumentosPanel } from "@/components/documentos/documentos-panel";
import { Organigrama, type DescripcionPuesto, type PersonaOrg } from "@/components/documentos/organigrama";
import { EnviarCatalogo } from "@/components/catalogo";
import { Card, PageHeader } from "@/components/ui";
import { CATALOGO, CATALOGO_VISIBLE } from "@/lib/marca";
import { requireUser } from "@/lib/auth/guards";
import { DOC_COLS, type DocumentoRow } from "@/lib/documentos";
import { getBusinessSettings } from "@/lib/quotes/server";
import { createClient } from "@/lib/supabase/server";

export default async function Documentos() {
  const u = await requireUser();
  const supabase = await createClient();
  const cfg = await getBusinessSettings(supabase);
  const [{ data, error }, desc, gente] = await Promise.all([
    supabase.from("documentos").select(DOC_COLS).order("titulo").order("created_at", { ascending: false }).limit(2000),
    supabase.from("documentos").select("id, puesto, version, fecha_emision, nombre_archivo, autor_nombre").eq("categoria", "Descripción de puesto").eq("vigente", true).not("puesto", "is", null),
    supabase.rpc("organigrama_personas"),
  ]);
  const editaOrg = ["coordinador_iso", "gerente", "ceo"].includes(u.rol);
  const iso = u.rol === "coordinador_iso";
  return (
    <div className="space-y-5">
      <PageHeader
        title="Documentos"
        subtitle={iso ? "Base de documentos del sistema de calidad. Tú los subes; todos los pueden consultar." : "Política de calidad, valores, manuales, procedimientos y formatos vigentes de ESC."}
      />
      {CATALOGO_VISIBLE && <Card className="flex flex-col gap-3 border-brand-200 bg-gradient-to-r from-brand-50 to-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <a href={CATALOGO.archivo} target="_blank" rel="noreferrer" className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#0f2f7a] to-[#1d5fd6] text-xs font-bold text-white">PDF</span>
          <span>
            <span className="block font-semibold text-slate-900">{CATALOGO.nombre} <span className="ml-1 rounded bg-brand-600 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white">Vigente</span></span>
            <span className="block text-sm text-slate-600">Catálogo de productos para clientes. Toca para abrirlo.</span>
          </span>
        </a>
        <EnviarCatalogo compacto />
      </Card>}
      {desc.error ? (
        editaOrg && <Card className="border-amber-200 bg-amber-50 text-sm text-amber-900">Para el organigrama con descripciones de puesto falta correr la actualización 0130.</Card>
      ) : (
        <Organigrama descripciones={(desc.data ?? []) as DescripcionPuesto[]} edita={editaOrg} personas={gente.error ? [] : ((gente.data ?? []) as PersonaOrg[])} />
      )}
      {error && <Card className="border-red-200 bg-red-50 text-sm text-red-800">No se pudieron cargar los documentos: {error.message}</Card>}
      <DocumentosPanel docs={(data ?? []) as DocumentoRow[]} iso={iso} today={DateTime.now().setZone(cfg.timezone).toISODate()!} pedirFirmas={MINUTA_CREATORS.includes(u.rol)} />
    </div>
  );
}
