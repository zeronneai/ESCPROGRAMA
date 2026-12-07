"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { pagarQuincenaAction } from "@/actions/ventas";
import { toast } from "@/components/feedback-global";
import { Button } from "@/components/ui";

/** Gerente o director: marcar la quincena como pagada (o quitarlo si fue un error). */
export function PagarQuincena({ corte, pagada }: { corte: string; pagada: boolean }) {
  const router = useRouter();
  const [pend, start] = useTransition();
  const cambiar = (si: boolean) =>
    start(async () => {
      const r = await pagarQuincenaAction(corte, si);
      if (!r.ok) return toast(r.error, "error");
      toast(si ? "Quincena marcada como pagada" : "Se quitó la marca de pagada", "success");
      router.refresh();
    });
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {pagada ? (
        <button type="button" disabled={pend} onClick={() => cambiar(false)} className="text-xs text-slate-500 hover:underline">Quitar “pagada” (fue un error)</button>
      ) : (
        <>
          <Button type="button" loading={pend} onClick={() => cambiar(true)}>✓ Marcar quincena como pagada</Button>
          <span className="text-xs text-slate-600">Al marcarla, sus facturas quedan como pagadas y ya no se mueven de quincena.</span>
        </>
      )}
    </div>
  );
}
