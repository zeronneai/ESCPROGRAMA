"use client";

import { useState } from "react";
import { Card } from "@/components/ui";
import type { MesCartera } from "@/lib/stats/cartera-mes";
import { money } from "@/lib/ventas";

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const nombreMes = (k: string, largo = false) => {
  const [y, m] = k.split("-").map(Number);
  return largo ? `${["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"][m - 1]} ${y}` : `${MESES[m - 1]} ${String(y).slice(2)}`;
};
const C = { aTiempo: "#cbd5e1", pagadoTarde: "#fca5a5", vencido: "#dc2626", porVencer: "#f59e0b" };

/**
 * Grafica de cartera vencida por mes de VENCIMIENTO (cuando cayo el limite de credito).
 * Cada barra es lo que vencia ese mes: cobrado a tiempo (gris), se vencio y ya se cobro (rojo claro),
 * sigue vencido (rojo) y por vencer (ambar). Arriba, el % que se vencio en ese mes: se queda aunque despues
 * se cobre. Al picar un mes se ven sus facturas que se vencieron.
 */
export function CarteraPorMes({ mxn, usd, vendedores }: { mxn: MesCartera[]; usd: MesCartera[]; vendedores: Record<string, string> }) {
  const hayUsd = usd.some((m) => m.total > 0);
  const [moneda, setMoneda] = useState<"MXN" | "USD">("MXN");
  const datos = moneda === "USD" ? usd : mxn;
  const [sel, setSel] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const max = Math.max(1, ...datos.map((m) => m.total));
  const totalVencido = datos.reduce((a, m) => a + m.vencido, 0);
  const totalSeVencio = datos.reduce((a, m) => a + m.vencido + m.pagadoTarde, 0);
  const totalMeses = datos.reduce((a, m) => a + m.total, 0);
  const elegido = datos.find((m) => m.mes === sel) ?? null;
  const H = 200;

  return (
    <Card className="space-y-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Cartera vencida por mes de vencimiento</h2>
          <p className="text-xs text-slate-500">Cada mes junta las facturas a crédito cuyo límite de crédito cayó ese mes. El % es lo que se venció ese mes y se queda aunque después se cobre. Con IVA.</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right">
            <p className="text-lg font-bold tabular-nums text-red-700">{totalMeses > 0 ? `${((totalSeVencio / totalMeses) * 100).toFixed(1)}%` : "0%"} se venció</p>
            <p className="text-[11px] text-slate-500">en 12 meses · hoy siguen vencidos {money(totalVencido, moneda)}</p>
          </div>
          {hayUsd && (
            <div className="flex rounded-lg border border-slate-200 p-0.5 text-xs font-semibold">
              {(["MXN", "USD"] as const).map((m) => (
                <button key={m} type="button" onClick={() => { setMoneda(m); setSel(null); }} className={`rounded-md px-2.5 py-1 ${moneda === m ? "bg-slate-800 text-white" : "text-slate-600"}`}>{m === "MXN" ? "Pesos" : "Dólares"}</button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-3 text-xs text-slate-600">
        {([["vencido", "Sigue vencido"], ["pagadoTarde", "Se venció y ya se cobró"], ["porVencer", "Por vencer"], ["aTiempo", "Cobrado a tiempo"]] as const).map(([k, t]) => (
          <span key={k} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: C[k] }} />{t}</span>
        ))}
      </div>

      {/* Detalle del mes bajo el mouse (fijo arriba de la grafica para que no se corte). */}
      <p className="min-h-[2.5rem] rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
        {(() => {
          const m = datos.find((x) => x.mes === hover) ?? elegido;
          if (!m) return "Pasa el mouse o pica un mes para ver su detalle.";
          if (!m.total) return <>Nada vencía en {nombreMes(m.mes, true)}.</>;
          return (
            <>
              <b className="text-slate-900">Vencían en {nombreMes(m.mes, true)}: {money(m.total, moneda)}</b> · Se venció <b className="text-red-700">{money(m.vencido + m.pagadoTarde, moneda)} ({m.pct.toFixed(1)}%)</b>
              {m.pagadoTarde > 0 && <> · de eso ya se cobró {money(m.pagadoTarde, moneda)}</>}
              {m.vencido > 0 && <> · <b className="text-red-700">sigue vencido {money(m.vencido, moneda)}</b></>}
              {m.porVencer > 0 && <> · por vencer {money(m.porVencer, moneda)}</>} · a tiempo {money(m.aTiempo, moneda)}
              {m.facturas.length > 0 && sel !== m.mes && <span className="text-slate-400"> · pica para ver {m.facturas.length} factura(s)</span>}
            </>
          );
        })()}
      </p>

      <div className="overflow-x-auto">
        <div className="flex min-w-[560px] items-end gap-1.5 border-b border-slate-200 pt-6" style={{ height: H + 24 }}>
          {datos.map((m) => {
            const alto = (v: number) => (v / max) * H;
            const activo = sel === m.mes;
            return (
              <button
                key={m.mes}
                type="button"
                onClick={() => setSel(activo ? null : m.mes)}
                onMouseEnter={() => setHover(m.mes)}
                onMouseLeave={() => setHover(null)}
                className={`group relative flex h-full flex-1 flex-col items-center justify-end rounded-t-md ${activo ? "bg-slate-100" : "hover:bg-slate-50"}`}
                aria-label={`${nombreMes(m.mes, true)}: se venció ${money(m.vencido + m.pagadoTarde, moneda)} de ${money(m.total, moneda)}`}
              >
                {m.total > 0 && <span className={`mb-1 text-[11px] font-bold tabular-nums ${m.pct > 0 ? "text-red-700" : "text-slate-400"}`}>{m.pct.toFixed(m.pct > 0 && m.pct < 10 ? 1 : 0)}%</span>}
                <span className="flex w-[62%] max-w-[44px] flex-col-reverse gap-[2px]">
                  {m.aTiempo > 0 && <span className="w-full rounded-b-[3px]" style={{ height: Math.max(2, alto(m.aTiempo)), background: C.aTiempo }} />}
                  {m.pagadoTarde > 0 && <span className="w-full" style={{ height: Math.max(2, alto(m.pagadoTarde)), background: C.pagadoTarde }} />}
                  {m.porVencer > 0 && <span className="w-full" style={{ height: Math.max(2, alto(m.porVencer)), background: C.porVencer }} />}
                  {m.vencido > 0 && <span className="w-full rounded-t-[4px]" style={{ height: Math.max(3, alto(m.vencido)), background: C.vencido }} />}
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex min-w-[560px] gap-1.5 pt-1">
          {datos.map((m) => <span key={m.mes} className={`flex-1 text-center text-[11px] ${sel === m.mes ? "font-bold text-slate-900" : "text-slate-500"}`}>{nombreMes(m.mes)}</span>)}
        </div>
      </div>

      {elegido && (
        <div className="space-y-2 rounded-lg border border-slate-200 p-3">
          <p className="text-sm font-semibold text-slate-900">
            Vencían en {nombreMes(elegido.mes, true)}: se venció {money(elegido.vencido + elegido.pagadoTarde, moneda)} de {money(elegido.total, moneda)} ({elegido.pct.toFixed(1)}%)
          </p>
          {elegido.facturas.length === 0 ? <p className="text-xs text-slate-500">Ninguna factura de ese mes se venció.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-xs">
                <thead className="text-left text-slate-500"><tr><th className="py-1 pr-2">Factura</th><th className="py-1 pr-2">Cliente</th><th className="py-1 pr-2">Vendedor</th><th className="py-1 pr-2">Venció</th><th className="py-1 pr-2 text-right">Días de atraso</th><th className="py-1 pr-2 text-right">Se venció</th><th className="py-1 text-right">Estado</th></tr></thead>
                <tbody>
                  {elegido.facturas.map((f) => (
                    <tr key={f.id} className="border-t border-slate-100">
                      <td className="py-1.5 pr-2 font-semibold">{f.factura ?? "-"}</td>
                      <td className="py-1.5 pr-2">{f.cliente ?? "-"}</td>
                      <td className="py-1.5 pr-2">{vendedores[f.vendedor_id] ?? "-"}</td>
                      <td className="py-1.5 pr-2 tabular-nums">{f.vence.split("-").reverse().join("/")}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums text-red-700">{f.dias}</td>
                      <td className="py-1.5 pr-2 text-right font-semibold tabular-nums">{money(f.monto, moneda)}</td>
                      <td className="py-1.5 text-right">{f.cobrada ? <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">Se cobró el {f.cobrada.split("-").reverse().join("/")}</span> : <span className="rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white">Sigue vencida</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
