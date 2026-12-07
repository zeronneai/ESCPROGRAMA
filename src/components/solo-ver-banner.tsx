"use client";

import { usePathname } from "next/navigation";

/** La gerente ve todo el portal; en Compras, Pagos y el periodo de metas es solo para ver. */
export function SoloVerBanner() {
  const p = usePathname();
  const aplica = p.startsWith("/comprador") || p === "/pagos" || p.startsWith("/pagos/") || p.startsWith("/periodo-metas");
  if (!aplica) return null;
  return (
    <p className="mb-4 rounded-md border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-700">
      👁️ <span className="font-semibold">Solo ver:</span> puedes revisar todo, pero aquí los cambios los hace Compras.
    </p>
  );
}
