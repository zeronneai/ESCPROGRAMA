"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { recotizacionMejorPrecioAction } from "@/actions/requests";
import { toast } from "@/components/feedback-global";
import { Button } from "@/components/ui";

/** Recotizacion abierta por el vendedor: Compras la vuelve a cotizar con otro costo. */
export function DarMejorPrecio({ requestId, compacto = false }: { requestId: string; compacto?: boolean }) {
  const router = useRouter();
  const [pend, start] = useTransition();
  const [abierto, setAbierto] = useState(false);
  const [nota, setNota] = useState("");
  const dar = () =>
    start(async () => {
      const r = await recotizacionMejorPrecioAction(requestId, nota);
      if (!r.ok) return toast(r.error, "error");
      toast("Listo: las partidas quedaron para volver a cotizar con el precio nuevo.", "success");
      setAbierto(false);
      router.refresh();
    });
  if (!abierto) return <Button type="button" className={compacto ? "px-2.5 py-1 text-xs" : ""} onClick={() => setAbierto(true)}>💲 Dar mejor precio</Button>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input value={nota} onChange={(e) => setNota(e.target.value)} maxLength={300} placeholder="Nota para el vendedor (opcional)" className="min-w-[200px] flex-1 rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
      <Button type="button" loading={pend} onClick={dar}>Volver a cotizar</Button>
      <button type="button" onClick={() => setAbierto(false)} className="text-xs text-slate-500 underline">Cancelar</button>
    </div>
  );
}
