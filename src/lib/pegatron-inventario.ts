import type { SupabaseClient } from "@supabase/supabase-js";
import { parteNorm, type FilaRecuento } from "./pegatron-recuento";

export interface ItemInv { clave: string; nombre: string | null; um: string | null; existencia: number; en_kardex: boolean; contado_at?: string | null; contado_por?: string | null; /** Otras claves del mismo articulo en Microsip (ej. la de Pegatron): ya van sumadas. */ alias?: string[] | null }
/** Por renglon del recuento (FilaRecuento.key): nuestros codigos ligados y cuanto hay de cada uno. */
export type InventarioPeg = Record<string, { claves: string[]; ligado: boolean; items: ItemInv[]; /** Piezas nuestras por cada unidad de Pegatron (ej. 36 por paquete). */ factor: number }>;

/** Codigos ligados a cada numero de parte de Pegatron (o la clave ESC que trae el texto) y su inventario al momento. */
export async function inventarioPegatron(supabase: SupabaseClient, filas: (Pick<FilaRecuento, "key" | "parte" | "clave"> & { articulo?: string })[]): Promise<InventarioPeg | null> {
  if (!filas.length) return {};
  // Sin numero de parte se liga por el texto del articulo.
  const llave = (f: { parte: string | null; articulo?: string }) => parteNorm(f.parte || f.articulo);
  const partes = [...new Set(filas.map(llave).filter(Boolean))];
  const { data: mapas, error } = partes.length ? await supabase.from("pegatron_partes").select("parte, claves, factor").in("parte", partes) : { data: [], error: null };
  // Sin la 0120 todavia no hay factor.
  const sinFactor = error && /factor/.test(error.message) ? await supabase.from("pegatron_partes").select("parte, claves").in("parte", partes) : null;
  if (error && (!sinFactor || sinFactor.error)) return null;
  const porParte = new Map((((sinFactor?.data ?? mapas) ?? []) as { parte: string; claves: string[]; factor?: number | string }[]).map((m) => [m.parte, { claves: m.claves, factor: Number(m.factor ?? 1) || 1 }]));
  const out: InventarioPeg = {};
  for (const f of filas) {
    const lig = porParte.get(llave(f));
    out[f.key] = { claves: lig?.claves ?? (f.clave ? [f.clave] : []), ligado: !!lig, items: [], factor: lig?.factor ?? 1 };
  }
  const todas = [...new Set(Object.values(out).flatMap((x) => x.claves))];
  if (todas.length) {
    const { data: inv, error: e2 } = await supabase.rpc("inventario_actual", { p_claves: todas });
    if (e2) return null;
    const porClave = new Map(((inv ?? []) as ItemInv[]).map((i) => [i.clave.toUpperCase(), { ...i, existencia: Number(i.existencia) }]));
    for (const x of Object.values(out)) {
      x.items = x.claves.map((c) => porClave.get(c.toUpperCase())).filter((i): i is ItemInv => !!i && (i.en_kardex || /^ESC-/i.test(i.clave)));
    }
  }
  return out;
}
