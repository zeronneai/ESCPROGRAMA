"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { cuentasConciliacionAction, subirConciliacionAction } from "@/actions/conciliaciones";
import { EVENTO_CAMBIO } from "@/components/realtime-sync";
import { toast } from "@/components/feedback-global";
import { Button, Card } from "@/components/ui";
import type { EstadoCuentaLeido } from "@/lib/estado-cuenta";
import { leerEstadoCuentaPdf } from "@/lib/estado-cuenta-pdf";
import { money2 } from "@/lib/ventas";

const fecha = (d: string | null) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" }) : "");

export interface CuentaFija { banco: string; cuenta: string; moneda: "MXN" | "USD"; nombre?: string | null }
const digitos = (s: string | null | undefined) => String(s ?? "").replace(/\D/g, "");

/**
 * Finanzas sube el estado de cuenta: se lee aqui mismo, se revisa y se guardan solo los abonos.
 * Con `cuentaFija` (desde el boton de cada cuenta) los abonos se guardan en ESA cuenta, aunque el PDF no traiga
 * el numero (formato nuevo de BBVA); si el PDF si trae otro numero, avisa y no deja subirlo.
 */
export function SubirConciliacion({ cuentaFija, onListo }: { cuentaFija?: CuentaFija; onListo?: () => void } = {}) {
  const router = useRouter();
  const [pend, start] = useTransition();
  const [leyendo, setLeyendo] = useState(false);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [leido, setLeido] = useState<EstadoCuentaLeido | null>(null);
  const [moneda, setMoneda] = useState<"MXN" | "USD">("MXN");
  const [error, setError] = useState<string | null>(null);
  // Formato nuevo de BBVA: el PDF no trae el numero de cuenta; se elige de las que ya se conocen.
  const [cuentas, setCuentas] = useState<{ banco: string; cuenta: string; moneda: string }[]>([]);
  const [cuenta, setCuenta] = useState("");
  useEffect(() => {
    if (!cuentaFija) cuentasConciliacionAction().then(setCuentas).catch(() => undefined);
  }, [cuentaFija]);
  // Si el PDF trae numero de cuenta y no es el de la cuenta elegida, no se deja subir.
  const otraCuenta = !!(cuentaFija && leido?.cuenta && digitos(leido.cuenta) !== digitos(cuentaFija.cuenta) && !digitos(cuentaFija.cuenta).endsWith(digitos(leido.cuenta)) && !digitos(leido.cuenta).endsWith(digitos(cuentaFija.cuenta)));
  const otroBanco = !!(cuentaFija && leido && leido.banco !== "Otro" && leido.banco.toLowerCase() !== cuentaFija.banco.toLowerCase());
  const opciones = leido && !leido.cuenta && !cuentaFija ? cuentas.filter((c) => c.banco === leido.banco && c.moneda === moneda) : [];
  useEffect(() => {
    if (leido && !leido.cuenta) setCuenta((x) => (opciones.some((o) => o.cuenta === x) ? x : opciones[0]?.cuenta ?? ""));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leido, moneda, cuentas.length]);

  const elegir = async (f: File | null) => {
    setLeido(null);
    setError(null);
    setArchivo(f);
    if (!f) return;
    setLeyendo(true);
    try {
      const r = await leerEstadoCuentaPdf(f);
      if (!r.abonos.length) setError("No encontré abonos en este PDF. ¿Es el estado de cuenta de BBVA o Banregio?");
      setLeido(r);
      setMoneda(cuentaFija ? cuentaFija.moneda : r.moneda);
    } catch {
      setError("No se pudo leer el PDF.");
    } finally {
      setLeyendo(false);
    }
  };
  const guardar = () =>
    start(async () => {
      if (!leido || !archivo || otraCuenta || otroBanco) return;
      const fd = new FormData();
      fd.set("pdf", archivo);
      fd.set("datos", JSON.stringify({ banco: cuentaFija?.banco ?? leido.banco, cuenta: cuentaFija?.cuenta ?? leido.cuenta ?? (cuenta || null), moneda: cuentaFija?.moneda ?? moneda, desde: leido.desde, hasta: leido.hasta, abonos: leido.abonos.map(({ fecha, descripcion, referencia, monto }) => ({ fecha, descripcion, referencia, monto })) }));
      const r = await subirConciliacionAction(fd);
      if (!r.ok) return toast(r.error, "error");
      window.dispatchEvent(new CustomEvent(EVENTO_CAMBIO, { detail: "conciliaciones" }));
      toast(r.nuevos ? `Listo: ${r.nuevos} abono(s) nuevo(s) para que los vendedores los identifiquen${r.repetidos ? ` (${r.repetidos} ya estaban)` : ""}.` : "Todos esos abonos ya estaban subidos.", "success");
      setArchivo(null);
      setLeido(null);
      if (onListo) {
        onListo();
        router.refresh();
      } else router.push(`/finanzas/conciliaciones/${r.id}`);
    });

  return (
    <Card className={`space-y-4 p-4 ${cuentaFija ? "border-0 shadow-none" : ""}`}>
      <div className={cuentaFija ? "pr-10" : ""}>
        <p className="font-semibold text-slate-900">{cuentaFija ? `Subir estado de cuenta de ${cuentaFija.nombre?.trim() || cuentaFija.banco} ···${cuentaFija.cuenta.slice(-4)}${cuentaFija.moneda === "USD" ? " (USD)" : ""}` : "Subir estado de cuenta"}</p>
        <p className="text-xs text-slate-500">PDF de BBVA (el formato nuevo de BBVA Empresas o el anterior) o Banregio. Se toman solo los abonos (fecha, descripción y monto); los cargos no se guardan. Si subes otra vez movimientos que ya estaban (misma fecha y monto en esa cuenta), no se repiten: solo se agregan los nuevos.</p>
      </div>
      <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-sm text-slate-600 hover:border-brand-500">
        <input type="file" accept="application/pdf" className="hidden" onChange={(e) => elegir(e.target.files?.[0] ?? null)} />
        <span className="font-medium text-brand-700">{archivo ? archivo.name : "Elegir PDF del estado de cuenta"}</span>
        {leyendo && (
          <span className="flex items-center gap-2 text-slate-600">
            <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden><circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.3" strokeWidth="3" /><path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></svg>
            Leyendo el estado de cuenta...
          </span>
        )}
      </label>
      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      {leido && leido.abonos.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
            <span><span className="text-slate-500">Banco:</span> <b>{cuentaFija?.banco ?? leido.banco}</b></span>
            {cuentaFija ? (
              <span><span className="text-slate-500">Cuenta:</span> <b>{cuentaFija.cuenta}</b>{!leido.cuenta && <span className="ml-1 text-xs text-slate-500">(el PDF no trae número: se guarda en esta)</span>}</span>
            ) : leido.cuenta ? (
              <span><span className="text-slate-500">Cuenta:</span> <b>{leido.cuenta}</b></span>
            ) : (
              <label className="flex items-center gap-1.5">
                <span className="text-slate-500">Cuenta:</span>
                {opciones.length ? (
                  <select value={cuenta} onChange={(e) => setCuenta(e.target.value)} className="rounded-md border border-slate-300 bg-white px-2 py-0.5 text-sm font-semibold">
                    {opciones.map((o) => <option key={o.cuenta} value={o.cuenta}>···{o.cuenta.slice(-4)} ({o.cuenta})</option>)}
                  </select>
                ) : <b className="text-amber-700">sin número (el PDF no lo trae)</b>}
              </label>
            )}
            {cuentaFija ? <span><span className="text-slate-500">Moneda:</span> <b>{cuentaFija.moneda === "USD" ? "Dólares" : "Pesos"}</b></span> : <span className="flex items-center gap-1.5">
              <span className="text-slate-500">Moneda:</span>
              {(["MXN", "USD"] as const).map((m) => (
                <button key={m} type="button" onClick={() => setMoneda(m)} className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${moneda === m ? (m === "USD" ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-700 bg-slate-700 text-white") : "border-slate-300 bg-white text-slate-600"}`}>{m === "USD" ? "Dólares" : "Pesos"}</button>
              ))}
            </span>}
            <span><span className="text-slate-500">Periodo:</span> {fecha(leido.desde)} al {fecha(leido.hasta)}</span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            <p className="rounded-lg border border-slate-200 px-3 py-2"><span className="block text-xs text-slate-500">Abonos</span><b>{leido.abonos.length}</b></p>
            <p className="rounded-lg border border-slate-200 px-3 py-2"><span className="block text-xs text-slate-500">Total abonos</span><b>{money2(leido.totalAbonos, moneda)}</b></p>
            <p className="rounded-lg border border-slate-200 px-3 py-2"><span className="block text-xs text-slate-500">Cargos (no se suben)</span><b>{leido.cargosIgnorados}</b></p>
            {leido.cuadran + leido.noCuadran > 0 ? (
              <p className={`rounded-lg border px-3 py-2 ${leido.noCuadran ? "border-amber-300 bg-amber-50" : "border-green-200 bg-green-50"}`}>
                <span className="block text-xs text-slate-500">Revisión con saldos</span>
                <b>{leido.noCuadran ? `${leido.noCuadran} no cuadran` : "Todo cuadra ✓"}</b>
              </p>
            ) : (
              <p className="rounded-lg border border-slate-200 px-3 py-2"><span className="block text-xs text-slate-500">Repetidos</span><b className="text-xs font-semibold">Los que ya estén (misma fecha y monto) no se suben otra vez</b></p>
            )}
          </div>
          <div className="max-h-96 overflow-auto rounded-lg border border-slate-200">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-100 text-xs text-slate-600">
                <tr><th className="px-3 py-2 text-left font-medium">Fecha</th><th className="px-3 py-2 text-left font-medium">Descripción</th><th className="px-3 py-2 text-right font-medium">Abono</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {leido.abonos.map((a, i) => (
                  <tr key={i}>
                    <td className="whitespace-nowrap px-3 py-1.5 align-top text-slate-600">{fecha(a.fecha)}</td>
                    <td className="px-3 py-1.5 text-slate-800">{a.descripcion}{a.referencia ? <span className="block text-xs text-slate-500">Ref. {a.referencia}</span> : null}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right align-top font-semibold tabular-nums">{money2(a.monto, moneda)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {(otraCuenta || otroBanco) && (
            <p className="rounded-md bg-red-50 px-3 py-2 text-sm font-semibold text-red-800">
              {otraCuenta ? `Este PDF es de la cuenta ${leido.cuenta}, no de la ···${cuentaFija!.cuenta.slice(-4)}.` : `Este PDF es de ${leido.banco}, no de ${cuentaFija!.banco}.`} Súbelo en la cuenta que le corresponde.
            </p>
          )}
          <Button type="button" onClick={guardar} loading={pend} disabled={otraCuenta || otroBanco}>Subir {leido.abonos.length} abono(s){cuentaFija ? ` a la cuenta ···${cuentaFija.cuenta.slice(-4)}` : " a Conciliaciones"}</Button>
        </div>
      )}
    </Card>
  );
}
