"use client";

import { useRouter } from "next/navigation";

/** Saltar de un proveedor a otro sin regresar a la lista. */
export function ProveedorSelect({ actual, opciones }: { actual: string; opciones: { id: string; nombre: string; origen: string }[] }) {
  const router = useRouter();
  return (
    <select className="ml-2 rounded-md border border-slate-300 px-2 py-1.5 text-sm text-slate-800" value={actual} onChange={(e) => router.push(`/comprador/planeacion?p=${e.target.value}`)}>
      <optgroup label="Asiáticos">{opciones.filter((o) => o.origen === "china").map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}</optgroup>
      <optgroup label="Americanos">{opciones.filter((o) => o.origen === "usa").map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}</optgroup>
      <optgroup label="Recurrentes locales">{opciones.filter((o) => o.origen === "local").map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}</optgroup>
    </select>
  );
}
