"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { revisarAbonoAction, ventaEsAbonoAction } from "@/actions/recepcion";
import { toast } from "@/components/feedback-global";
import { Button, Card, Input } from "@/components/ui";
import { fechaCorta, type AbonoRec } from "@/lib/recepcion";
import { useOcupado } from "@/lib/use-ocupado";
import { money2 } from "@/lib/ventas";

const ESTADO = {
  por_recibir: { label: "Por recibir", cls: "bg-amber-100 text-amber-800" },
  recibida: { label: "✓ Abono recibido", cls: "bg-green-600 text-white" },
  rechazada: { label: "Rechazado", cls: "bg-red-100 text-red-800" },
} as const;
const MOTIVOS = ["Falta el comprobante del abono", "El monto del abono no coincide", "El total de la factura no coincide"];

/**
 * Recepcion de abonos: pagos que no cubren toda la factura. Por cada factura se ve el total,
 * cada abono y lo que resta. Finanzas marca el abono recibido; el vendedor solo ve como va.
 */
export function AbonosRecepcion({ abonos, modo, falta = false }: { abonos: AbonoRec[]; modo: "vendedor" | "finanzas" | "lectura"; falta?: boolean }) {
  const router = useRouter();
  const { correr, es, alguno } = useOcupado();
  const finanzas = modo === "finanzas";
  const [ver, setVer] = useState<"pendientes" | "todos">(finanzas ? "pendientes" : "todos");
  const [rechazo, setRechazo] = useState<{ id: string; motivo: string } | null>(null);

  const grupos = useMemo(() => {
    const m = new Map<string, AbonoRec[]>();
    for (const a of abonos) m.set(a.venta_id, [...(m.get(a.venta_id) ?? []), a]);
    return [...m.values()]
      .map((l) => l.sort((a, b) => a.abonado - b.abonado))
      .filter((l) => ver === "todos" || l.some((a) => a.estado === "por_recibir"));
  }, [abonos, ver]);
  const porRecibir = abonos.filter((a) => a.estado === "por_recibir").length;

  const revisar = (a: AbonoRec, estado: "por_recibir" | "recibida" | "rechazada", motivo?: string) =>
    correr(`${a.id}:${estado}`, async () => {
      const r = await revisarAbonoAction(a.id, estado, motivo);
      if (!r.ok) return toast(r.error, "error");
      setRechazo(null);
      toast(estado === "recibida" ? `Abono de ${a.folio} recibido` : estado === "rechazada" ? "Abono rechazado: se le avisó al vendedor" : "Listo", "success");
      router.refresh();
    });

  if (falta) return null;
  if (!abonos.length && modo !== "finanzas") return null;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Recepción de abonos {porRecibir > 0 && <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">{porRecibir} por recibir</span>}
          </h2>
          <p className="text-xs text-slate-500">
            {finanzas
              ? "Pagos que no cubren toda la factura. Aquí no se recibe la factura, solo el abono; la factura física llega cuando quede pagada completa."
              : "Abonos que identificaste. La factura física se entrega hasta que quede pagada completa."}
          </p>
        </div>
        {abonos.length > 0 && (
          <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-semibold">
            {(["pendientes", "todos"] as const).map((v) => (
              <button key={v} type="button" onClick={() => setVer(v)} className={`rounded-md px-3 py-1 ${ver === v ? "bg-slate-800 text-white" : "text-slate-600"}`}>{v === "pendientes" ? "Por recibir" : "Todos"}</button>
            ))}
          </div>
        )}
      </div>

      {grupos.length === 0 && <Card className="p-4 text-sm text-slate-500">{abonos.length ? "No hay abonos por recibir." : "Todavía no hay abonos identificados."}</Card>}

      {grupos.map((l) => {
        const f = l[0];
        const ult = l[l.length - 1];
        const pct = f.total > 0 ? Math.min(100, (ult.abonado / f.total) * 100) : 0;
        return (
          <Card key={f.venta_id} className="space-y-3 border-sky-200 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-sm font-bold text-slate-900">
                  {f.folio}
                  {f.anterior && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">antes de nov.</span>}
                  {f.pagada && <span className="ml-2 rounded bg-green-100 px-1.5 py-0.5 text-[10px] font-semibold text-green-800">ya quedó pagada</span>}
                </p>
                <p className="text-xs text-slate-500">{[f.cliente, modo !== "vendedor" ? f.vendedor : null].filter(Boolean).join(" · ")}</p>
              </div>
              <div className="grid grid-cols-3 gap-x-4 text-right text-xs text-slate-500">
                <span>Total de la factura<b className="block text-sm tabular-nums text-slate-900">{money2(f.total, f.moneda)}</b></span>
                <span>Abonado<b className="block text-sm tabular-nums text-sky-700">− {money2(ult.abonado, f.moneda)}</b></span>
                <span>Restan<b className={`block text-sm tabular-nums ${f.pagada ? "text-green-700" : "text-red-700"}`}>{f.pagada ? money2(0, f.moneda) : money2(ult.resta, f.moneda)}</b></span>
              </div>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
              <div className="h-full rounded-full bg-sky-500" style={{ width: `${f.pagada ? 100 : pct}%` }} />
            </div>
            <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {l.map((a, i) => (
                <div key={a.id} className={`space-y-2 px-3 py-2.5 ${a.estado === "recibida" ? "bg-green-50/60" : a.estado === "rechazada" ? "bg-red-50/60" : finanzas ? "bg-amber-50/70" : ""}`}>
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="min-w-0 flex-1 text-sm">
                      <span className="font-semibold text-slate-900">Abono {i + 1}: {money2(a.abono, a.moneda)}</span>
                      <span className="text-slate-500"> · {fechaCorta(a.fecha)}</span>
                      <span className="block truncate text-xs text-slate-500">
                        {money2(a.total, a.moneda)} − {money2(a.abonado, a.moneda)} abonado = <b className="text-slate-700">restan {money2(a.resta, a.moneda)}</b>
                        {a.referencia ? ` · ${a.referencia}` : ""}
                      </span>
                    </span>
                    {finanzas && a.estado === "por_recibir" ? (
                      <span className="flex shrink-0 gap-1.5">
                        <button type="button" disabled={alguno} onClick={() => revisar(a, "recibida")} className="rounded-lg border border-green-600 bg-green-600 px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-green-700 disabled:opacity-50">{es(`${a.id}:recibida`) ? "Guardando…" : "✓ Recibir abono"}</button>
                        <button type="button" disabled={alguno} onClick={() => setRechazo({ id: a.id, motivo: "" })} className="rounded-lg border border-red-500 bg-white px-3 py-2 text-xs font-semibold text-red-700 shadow-sm hover:bg-red-50 disabled:opacity-50">✗ Rechazar</button>
                      </span>
                    ) : (
                      <span className="flex shrink-0 items-center gap-2">
                        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${ESTADO[a.estado].cls}`}>{a.estado === "por_recibir" && modo === "vendedor" ? "Finanzas aún no lo recibe" : ESTADO[a.estado].label}</span>
                        {finanzas && <button type="button" disabled={alguno} onClick={() => revisar(a, "por_recibir")} className="text-xs text-slate-500 hover:underline">Deshacer</button>}
                      </span>
                    )}
                  </div>
                  {a.estado === "rechazada" && a.motivo && <p className="text-xs font-medium text-red-800">Motivo: {a.motivo}</p>}
                  {rechazo?.id === a.id && (
                    <div className="space-y-2 rounded-md border border-red-200 bg-white p-2">
                      <div className="flex flex-wrap gap-1.5">
                        {MOTIVOS.map((m) => (
                          <button key={m} type="button" onClick={() => setRechazo({ id: a.id, motivo: m })} className={`rounded-full border px-2.5 py-1 text-xs ${rechazo.motivo === m ? "border-red-600 bg-red-600 text-white" : "border-slate-300 text-slate-700"}`}>{m}</button>
                        ))}
                      </div>
                      <Input value={rechazo.motivo} maxLength={500} onChange={(ev) => setRechazo({ id: a.id, motivo: ev.target.value })} placeholder="¿Por qué se rechaza?" />
                      <div className="flex gap-2">
                        <Button type="button" variant="danger" className="text-xs" disabled={!rechazo.motivo.trim() || alguno} loading={es(`${a.id}:rechazada`)} onClick={() => revisar(a, "rechazada", rechazo.motivo)}>Rechazar abono</Button>
                        <Button type="button" variant="secondary" className="text-xs" onClick={() => setRechazo(null)}>Cancelar</Button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Card>
        );
      })}
    </section>
  );
}

/**
 * "Es solo un abono": el pago se identifico como pago total, pero no cubre toda la factura.
 * La factura vuelve a por cobrar con lo que resta y el pago pasa a Recepcion de abonos.
 * Va dentro de un contenedor flex-wrap: el boton queda en el renglon y el panel abajo, a todo lo ancho.
 */
export function EsSoloAbono({ ventaId, folio, monto, moneda, anterior }: { ventaId: string; folio: string | null; monto: number; moneda: string; anterior?: boolean }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [total, setTotal] = useState(String(monto || ""));
  const [guardando, setGuardando] = useState(false);
  const guardar = async () => {
    setGuardando(true);
    const r = await ventaEsAbonoAction(ventaId, anterior ? Number(total) : null);
    setGuardando(false);
    if (!r.ok) return toast(r.error, "error");
    toast(`${folio ?? "La factura"} quedó como abono: restan ${money2(r.resta, moneda)} con IVA`, "success");
    setAbierto(false);
    router.refresh();
  };
  return (
    <>
      <button type="button" onClick={(e) => { e.preventDefault(); setAbierto((x) => !x); }} className="shrink-0 rounded-lg border border-sky-500 bg-white px-3 py-2 text-xs font-semibold text-sky-700 shadow-sm hover:bg-sky-50">Es solo un abono</button>
      {abierto && (
        <div className="w-full space-y-2 rounded-md border border-sky-200 bg-sky-50 p-3 text-xs text-sky-950">
          <p>
            <b>El pago no cubre toda la factura {folio}.</b> La factura vuelve a por cobrar con lo que resta, no se recibe la factura física todavía y el pago pasa a <b>Recepción de abonos</b>.
          </p>
          {anterior ? (
            <label className="flex flex-wrap items-center gap-2">
              Total real de la factura (con IVA)
              <span className="flex items-center rounded-md border border-slate-300 bg-white px-2">
                <span className="text-slate-400">$</span>
                <input type="number" min={0} step="0.01" value={total} onChange={(e) => setTotal(e.target.value)} className="w-32 px-1 py-1.5 text-right text-sm outline-none" aria-label={`Total con IVA de ${folio ?? "la factura"}`} />
              </span>
              <span className="text-sky-800">Si el vendedor puso el monto del abono como total, corrígelo aquí.</span>
            </label>
          ) : (
            <p>Total de la factura: <b>{money2(monto, moneda)}</b> con IVA.</p>
          )}
          <div className="flex gap-2">
            <Button type="button" className="text-xs" loading={guardando} disabled={anterior && !(Number(total) > 0)} onClick={guardar}>Sí, es un abono</Button>
            <Button type="button" variant="secondary" className="text-xs" onClick={() => setAbierto(false)}>Cancelar</Button>
          </div>
        </div>
      )}
    </>
  );
}
