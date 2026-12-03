"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/guards";
import { friendlyError } from "@/lib/quotes/server";
import { createClient } from "@/lib/supabase/server";
import { CUSTOMER_COLS, customerSchema, sucursalSchema, type CustomerInput, type CustomerRecord, type SucursalInput } from "@/lib/validation/customer";
import type { Result } from "./requests";

const COLS = CUSTOMER_COLS;
type Fields = Record<string, string>;
const fieldErrors = (issues: z.core.$ZodIssue[]): Fields => Object.fromEntries(issues.map((i) => [String(i.path[0] ?? "form"), i.message]));

/** Alta de cliente en la base general (vendedor o comprador). Si ya existe con ese nombre, se avisa. */
export async function saveCustomerAction(
  id: string | null,
  input: CustomerInput,
): Promise<Result<{ customer: CustomerRecord }> & { fields?: Fields; existente?: CustomerRecord }> {
  const u = await requireUser();
  const parsed = customerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message, fields: fieldErrors(parsed.error.issues) };
  const supabase = await createClient();
  const v = parsed.data;

  // Nombre unico (sin importar mayusculas): evita duplicar clientes de la base general (el buscador ve todos).
  const { data: found } = await supabase.rpc("buscar_clientes", { p_q: v.nombre, p_limit: 10 });
  const dup = ((found ?? []) as { id: string; nombre: string }[]).filter((c) => c.nombre.trim().toLowerCase() === v.nombre.toLowerCase());
  if (dup?.[0] && dup[0].id !== id) {
    // Se regresa el que ya existe para que lo puedan usar con un click (antes solo decia "ya existe" y no lo mostraba).
    const { data: ex } = await supabase.from("customers").select(COLS).eq("id", dup[0].id).maybeSingle();
    return { ok: false, error: `"${dup[0].nombre}" ya está registrado.`, fields: { nombre: "Ya existe" }, existente: (ex as CustomerRecord | null) ?? undefined };
  }

  const q = id
    ? supabase.from("customers").update(v).eq("id", id).select(COLS).single()
    : supabase.from("customers").insert({ ...v, created_by: u.id }).select(COLS).single();
  const { data, error } = await q;
  if (error) return { ok: false, error: friendlyError(error.message) };
  // Un vendedor que da de alta un PROSPECTO lo ve de inmediato en su Prospeccion (En proceso). Antes solo
  // quedaba en la base general y, si no terminaba de guardar la bitacora, "desaparecia".
  if (!id && v.tipo === "prospecto" && (u.rol === "vendedor" || u.rol === "jefe_ventas")) {
    const c = data as CustomerRecord;
    await supabase.from("bitacora").insert({ customer_id: c.id, vendedor_id: u.id, created_by: u.id, origen: "vendedor" });
    revalidatePath("/vendedor/bitacora");
    revalidatePath("/ventas", "layout");
  }
  revalidatePath("/vendedor/clientes");
  revalidatePath("/comprador/clientes");
  revalidatePath("/ventas/clientes");
  return { ok: true, customer: data as CustomerRecord };
}

/** Solo comprador: activar o desactivar (la base lo vuelve a validar). */
export async function setCustomerActiveAction(id: string, activo: boolean): Promise<Result> {
  const u = await requireUser();
  if (u.rol !== "comprador") return { ok: false, error: "Solo el comprador puede desactivar clientes" };
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "Cliente inválido" };
  const supabase = await createClient();
  const { error } = await supabase.from("customers").update({ activo }).eq("id", id);
  if (error) return { ok: false, error: friendlyError(error.message) };
  revalidatePath("/comprador/clientes");
  revalidatePath("/vendedor/clientes");
  return { ok: true };
}

/** Buscador de clientes (los vendedores no ven la lista completa): minimo 2 letras, maximo 10 resultados. */
export async function searchCustomersAction(q: string): Promise<CustomerRecord[]> {
  await requireUser();
  const term = z.string().trim().min(2).max(80).safeParse(q);
  if (!term.success) return [];
  const supabase = await createClient();
  const { data } = await supabase.rpc("buscar_clientes", { p_q: term.data, p_limit: 10 });
  return ((data ?? []) as CustomerRecord[]).map((c) => ({ ...c }));
}

/** Comprador o jefa de ventas: regresar a prospecto (la base lo valida). */
export async function setCustomerKindAction(id: string, tipo: "cliente" | "prospecto"): Promise<Result> {
  await requireUser();
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "Cliente inválido" };
  const supabase = await createClient();
  const { error } = await supabase.from("customers").update({ tipo }).eq("id", id);
  if (error) return { ok: false, error: friendlyError(error.message) };
  revalidatePath("/comprador/clientes");
  revalidatePath("/ventas/clientes");
  return { ok: true };
}

/** Sucursales de un cliente (otras direcciones con titulo). */
export async function listSucursalesAction(parentId: string): Promise<CustomerRecord[]> {
  await requireUser();
  if (!z.string().uuid().safeParse(parentId).success) return [];
  const supabase = await createClient();
  const { data } = await supabase.from("customers").select(COLS).eq("parent_id", parentId).order("sucursal");
  return (data ?? []) as CustomerRecord[];
}

/** Alta o edicion de una sucursal: cliente aparte que toma razon social, RFC y giro de la matriz. */
export async function saveSucursalAction(
  parentId: string,
  id: string | null,
  input: SucursalInput,
): Promise<Result<{ customer: CustomerRecord }> & { fields?: Fields; existente?: CustomerRecord }> {
  const u = await requireUser();
  if (!z.string().uuid().safeParse(parentId).success) return { ok: false, error: "Cliente inválido" };
  const parsed = sucursalSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message, fields: fieldErrors(parsed.error.issues) };
  const supabase = await createClient();
  const { data: parent } = await supabase.from("customers").select("id, tipo, giro, parent_id").eq("id", parentId).maybeSingle();
  if (!parent) return { ok: false, error: "No encontramos el cliente" };
  if (parent.parent_id) return { ok: false, error: "Una sucursal no puede tener sucursales. Agrégala al cliente principal." };
  const v = parsed.data;
  const q = id
    ? supabase.from("customers").update(v).eq("id", id).eq("parent_id", parentId).select(COLS).single()
    : supabase
        .from("customers")
        .insert({ ...v, parent_id: parentId, nombre: v.sucursal, tipo: parent.tipo, giro: parent.giro ?? "N/A", created_by: u.id })
        .select(COLS)
        .single();
  const { data, error } = await q;
  if (error) {
    if (/customers_nombre_key|duplicate/.test(error.message)) return { ok: false, error: "Ese cliente ya tiene una sucursal con ese nombre", fields: { sucursal: "Ya existe" } };
    return { ok: false, error: friendlyError(error.message) };
  }
  revalidatePath("/vendedor/clientes");
  revalidatePath("/comprador/clientes");
  revalidatePath("/ventas/clientes");
  return { ok: true, customer: data as CustomerRecord };
}
