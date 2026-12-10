import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/** Abre el PDF para firmar de una minuta (liga temporal). La base valida que la pueda ver. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "no_encontrado" }, { status: 404 });
  const supabase = await createClient();
  const { data } = await supabase.from("minutas").select("adjunto_path, adjunto_nombre").eq("id", id).maybeSingle();
  if (!data?.adjunto_path) return NextResponse.json({ error: "sin_archivo" }, { status: 404 });
  const descargar = new URL(req.url).searchParams.has("descargar");
  const { data: s } = await supabase.storage.from("minutas").createSignedUrl(data.adjunto_path, 300, descargar ? { download: data.adjunto_nombre ?? "documento.pdf" } : undefined);
  if (!s?.signedUrl) return NextResponse.json({ error: "sin_archivo" }, { status: 404 });
  return NextResponse.redirect(s.signedUrl);
}
