"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { buscarFacturasAction, identificarPagoAction, identificarParaAction, tomarPagoAction, type FacturaBuscada } from "@/actions/conciliaciones";
import { toast } from "@/components/feedback-global";
import { FacturaForm } from "@/components/almacen/factura-form";
import { Button } from "@/components/ui";
import { ComisionEditor, completa, filaDe, payloadDe, type FilaCom } from "@/components/ventas/comision-editor";
import { diasRestantes, foliosSugeridos, type MovConc } from "@/lib/conciliaciones";
import { money2 } from "@/lib/ventas";


/**
 * El vendedor dice que facturas paga este abono. Si la factura ya esta en su bitacora y no esta pagada,
 * se pide su comision aqui mismo y queda pagada con la fecha del abono. Si no la ha subido, el pago
 * queda apartado hasta que suba el PDF.
 */
/** abono: null = se sugiere solo (si el total de la factura es mayor que el pago). */
type Fila = { folio: string; tipo: "" | "anterior" | "nueva"; total: string; fecha: string; abono: boolean | null };
const filaVacia = (folio = ""): Fila => ({ folio, tipo: "", total: "", fecha: "", abono: null });
const normF = (f: string) => f.toUpperCase().replace(/[^A-Z0-9]/g, "");

export function TomarPago({ mov, onClose, today, almacen = false }: { mov: MovConc; onClose: () => void; today?: string; almacen?: boolean }) {
  const [pend, start] = useTransition();
  const [filas, setFilas] = useState<Fila[]>([filaVacia()]);
  const [buscando, setBuscando] = useState(false);
  const [facturas, setFacturas] = useState<(FacturaBuscada & { filas: FilaCom[]; parcial: boolean })[] | null>(null);
  const sugeridos = foliosSugeridos(mov.descripcion);
  const [subirPara, setSubirPara] = useState<number | null>(null);

  const folios = [...new Set(filas.map((f) => f.folio.trim().toUpperCase()).filter(Boolean))];
  // Las facturas ya revisadas se quedan (con lo que el vendedor ya capturo) aunque agregue o cambie otra:
  // solo se busca la nueva. Asi la pantalla no se "brinca" hasta arriba cada vez que agregan una factura.
  const vigentes = (facturas ?? []).filter((x) => folios.some((f) => normF(f) === normF(x.folio)));
  const porBuscar = folios.filter((f) => !vigentes.some((x) => normF(x.folio) === normF(f)));
  const listas = folios.length > 0 && porBuscar.length === 0;
  const cambiar = (i: number, cambio: Partial<Fila>) => {
    setFilas((x) => x.map((f, j) => (j === i ? { ...f, ...cambio } : f)));
  };
  const revisar = async (lista = porBuscar) => {
    if (!folios.length) return toast("Escribe el folio de la factura que paga este abono", "error");
    if (!lista.length) return;
    setBuscando(true);
    const r = await buscarFacturasAction(lista);
    setBuscando(false);
    if (!r.ok) return toast(r.error, "error");
    // Si el abono no alcanza para lo que falta de la factura (con IVA), se sugiere "abono parcial" (cuando es una sola).
    const una = folios.length === 1;
    const nuevas = r.facturas.map((f) => {
      const falta = f.monto != null ? f.monto * (1 - Math.min(f.cobrado, 100) / 100) : null;
      return { ...f, filas: f.lineas.map(filaDe), parcial: una && !!f.venta_id && !f.pagada && falta != null && mov.monto < falta - 1 };
    });
    setFacturas((x) => [...(x ?? []).filter((y) => !nuevas.some((n) => normF(n.folio) === normF(y.folio))), ...nuevas]);
    // La pantalla se queda en la factura que se acaba de revisar (no regresa a la primera).
    const idx = filas.findIndex((f) => lista.some((l) => normF(l) === normF(f.folio)));
    if (idx >= 0) verFila.current = idx;
  };
  // Renglon al que hay que regresar la vista despues de que cambia el contenido (revisar, subir PDF).
  const liRefs = useRef<(HTMLLIElement | null)[]>([]);
  const verFila = useRef<number | null>(null);
  useEffect(() => {
    if (verFila.current == null) return;
    const i = verFila.current;
    verFila.current = null;
    // Espera a que se pinte lo nuevo (la comision de la factura) antes de acomodar la vista.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const el = liRefs.current[i];
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.top < 70 || r.top > window.innerHeight * 0.6) el.scrollIntoView({ block: "start", behavior: "smooth" });
    }));
  });
  // Al agregar una factura: la pantalla se va a la nueva y el cursor queda listo para escribir el folio.
  const filaRefs = useRef<(HTMLInputElement | null)[]>([]);
  const irA = useRef<number | null>(null);
  useEffect(() => {
    if (irA.current == null) return;
    const el = filaRefs.current[irA.current];
    irA.current = null;
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.focus({ preventScroll: true });
  }, [filas.length]);
  const otraFila = () => {
    irA.current = filas.length;
    setFilas((x) => [...x, filaVacia()]);
  };
  const agregar = (folio: string) => {
    if (folios.some((f) => normF(f) === normF(folio))) return;
    setFilas((x) => {
      const vacia = x.findIndex((f) => !f.folio.trim());
      if (vacia < 0) irA.current = x.length;
      return vacia >= 0 ? x.map((f, j) => (j === vacia ? { ...f, folio } : f)) : [...x, filaVacia(folio)];
    });
  };
  const deFila = (f: Fila) => vigentes.find((x) => normF(x.folio) === normF(f.folio));
  const porCobrar = vigentes.filter((f) => f.venta_id && !f.pagada && !f.parcial && !f.anterior);
  const incompletas: { folio: string; x: FilaCom | null }[] = porCobrar.flatMap((f): { folio: string; x: FilaCom | null }[] => (f.filas.length ? f.filas.filter((x) => !completa(x)).map((x) => ({ folio: f.folio, x })) : [{ folio: f.folio, x: null }]));
  const faltaComision = incompletas.length > 0;
  const sinEncontrar = filas.filter((f) => f.folio.trim() && deFila(f) && !deFila(f)?.venta_id);
  const faltaTipo = sinEncontrar.filter((f) => !f.tipo);
  const faltaTotal = sinEncontrar.filter((f) => f.tipo === "anterior" && !(Number(f.total) > 0));
  const faltaFecha = sinEncontrar.filter((f) => f.tipo === "anterior" && !(f.fecha && f.fecha < "2026-11-01"));
  // Factura de antes de noviembre que este pago no cubre completa: es un abono (se puede quitar la palomita).
  const esAbono = (f: Fila) => f.tipo === "anterior" && (f.abono ?? (Number(f.total) > mov.monto + 1 && sinEncontrar.length === 1 && vigentes.filter((x) => x.venta_id).length === 0));
  // Suma con IVA: el total de las de la bitacora + el total neto de las anteriores.
  const suma = vigentes.reduce((a, f) => a + (f.monto ?? 0), 0) + sinEncontrar.filter((f) => f.tipo === "anterior").reduce((a, f) => a + (Number(f.total) || 0), 0);
  const tomar = () =>
    start(async () => {
      if (!listas) return toast("Primero revisa las facturas nuevas", "error");
      // Todo en un solo envio: facturas de antes de noviembre, comisiones y el pago.
      const r = await identificarPagoAction({
        movId: mov.id,
        folios,
        parciales: [...vigentes.filter((f) => f.venta_id && !f.pagada && f.parcial).map((f) => f.folio), ...sinEncontrar.filter(esAbono).map((f) => f.folio.trim().toUpperCase())],
        anteriores: sinEncontrar.filter((x, k, l) => x.tipo === "anterior" && l.findIndex((y) => normF(y.folio) === normF(x.folio)) === k).map((f) => ({ folio: f.folio.trim().toUpperCase(), total: Number(f.total), fecha: f.fecha })),
        moneda: mov.moneda === "USD" ? "USD" : "MXN",
        comisiones: porCobrar.map((f) => ({ ventaId: f.venta_id!, folio: f.folio, lineas: f.filas.map(payloadDe) })),
      });
      if (!r.ok) return toast(r.error, "error");
      const pagadas = r.resultado.filter((x) => x.estado === "pagada").length;
      const pendientes = r.resultado.filter((x) => x.estado === "pendiente").length;
      const parciales = r.resultado.filter((x) => x.estado === "parcial").length;
      toast(
        [pagadas && `${pagadas} factura(s) quedaron pagadas`, parciales && `${parciales} abono(s) parcial(es) ligado(s)`, pendientes && `${pendientes} quedan apartadas hasta que subas su PDF`].filter(Boolean).join(" · ") || "Pago tomado",
        "success",
      );
      // La respuesta del envio ya trae la pagina actualizada: no hace falta otra recarga.
      onClose();
    });

  return (
    <div className="mt-2 w-full space-y-3 rounded-xl border-2 border-brand-600 bg-brand-50/40 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold text-brand-950">Identificar abono de {money2(mov.monto, mov.moneda)}: ¿qué factura(s) paga?</p>
        <button type="button" onClick={onClose} className="text-xs text-slate-500 hover:underline">Cancelar</button>
      </div>
      {diasRestantes(mov.created_at) <= 0 && (
        <p className="rounded-md bg-red-50 px-3 py-2 text-xs font-medium text-red-800">Este pago ya pasó los 7 días para identificarlo: la comisión de estas facturas baja 10% y se paga hasta la siguiente quincena.</p>
      )}
      <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
        <b>Si la factura es de antes de noviembre</b>, solo pon el folio, la fecha y el total neto (con IVA). <b>Si es de noviembre en adelante</b>, sube su PDF (si ya está en tu bitácora, solo pon el folio).
      </div>
      {sugeridos.some((s) => !folios.some((f) => normF(f) === normF(s))) && (
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
          En la descripción viene:
          {sugeridos.filter((s) => !folios.some((f) => normF(f) === normF(s))).map((s) => <button key={s} type="button" onClick={() => agregar(s)} className="rounded-full border border-slate-300 bg-white px-2 py-0.5 font-mono hover:border-brand-600">+ {s}</button>)}
        </p>
      )}

      <ol className="space-y-2">
        {filas.map((fila, i) => {
          const f = fila.folio.trim() ? deFila(fila) : undefined;
          const noEsta = !!f && !!fila.folio.trim() && !f.venta_id;
          const k = facturas?.findIndex((x) => x === f) ?? -1;
          return (
            <li key={i} ref={(el) => { liRefs.current[i] = el; }} className={`scroll-mt-20 rounded-lg border bg-white p-2.5 ${noEsta ? "border-amber-300" : f?.venta_id ? (f.pagada ? "border-slate-200" : "border-green-300") : "border-slate-200"}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-5 text-right text-xs font-semibold text-slate-400">{i + 1}.</span>
                <input
                  value={fila.folio}
                  onChange={(e) => cambiar(i, { folio: e.target.value.toUpperCase() })}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); revisar(); } }}
                  ref={(el) => { filaRefs.current[i] = el; }}
                  placeholder="Folio de la factura (ej. FP5736)"
                  aria-label={`Folio de la factura ${i + 1}`}
                  className="w-48 rounded-md border border-slate-300 px-3 py-1.5 font-mono text-sm uppercase"
                />
                {f?.venta_id && (
                  <span className="text-sm">
                    <b>Encontrada</b>{f.cliente ? ` · ${f.cliente}` : ""}{f.monto != null ? ` · ${money2(f.monto, f.moneda ?? "MXN")} con IVA` : ""}
                  </span>
                )}
                {filas.length > 1 && (
                  <button type="button" onClick={() => setFilas((x) => x.filter((_, j) => j !== i))} className="ml-auto rounded px-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700" aria-label="Quitar esta factura">✕</button>
                )}
              </div>

              {noEsta && (
                <div className="mt-2 space-y-2 pl-7">
                  <p className="text-xs text-amber-800">No está en tu bitácora. ¿De cuándo es la factura?</p>
                  <div className="flex flex-wrap gap-2">
                    {([["anterior", "Antes de noviembre"], ["nueva", "De noviembre en adelante"]] as const).map(([t, txt]) => (
                      <button key={t} type="button" onClick={() => cambiar(i, { tipo: t })} className={`rounded-full border px-3 py-1 text-xs font-semibold ${fila.tipo === t ? "border-brand-600 bg-brand-600 text-white" : "border-slate-300 bg-white text-slate-700 hover:border-brand-500"}`}>
                        {txt}
                      </button>
                    ))}
                  </div>
                  {fila.tipo === "anterior" && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-700">
                    <label className="flex items-center gap-2">
                      Fecha de la factura
                      <input type="date" max="2026-10-31" value={fila.fecha} onChange={(e) => cambiar(i, { fecha: e.target.value })} className={`rounded-md border px-2 py-1.5 text-sm ${fila.fecha && fila.fecha >= "2026-11-01" ? "border-red-400 bg-red-50" : "border-slate-300"}`} aria-label={`Fecha de la factura ${fila.folio}`} />
                    </label>
                    <label className="flex flex-wrap items-center gap-2">
                      Total neto (con IVA)
                      <span className="flex items-center rounded-md border border-slate-300 bg-white px-2">
                        <span className="text-slate-400">$</span>
                        <input type="number" min={0} step="0.01" value={fila.total} onChange={(e) => cambiar(i, { total: e.target.value })} className="w-32 px-1 py-1.5 text-right text-sm outline-none" placeholder="0.00" aria-label={`Total neto con IVA de ${fila.folio}`} />
                      </span>
                    </label>
                    <span className="w-full text-slate-500">{fila.fecha && fila.fecha >= "2026-11-01" ? <b className="text-red-700">Esa fecha es de noviembre o después: esa factura se sube con su PDF.</b> : esAbono(fila) ? "No tienes que subir el PDF. Queda en tu bitácora con lo que falta por cobrar." : "No tienes que subir el PDF. Queda en tu bitácora como pagada y la puedes entregar en Recepción de facturas."}</span>
                    {Number(fila.total) > 0 && (
                      <label className="flex w-full items-start gap-2 rounded-md bg-sky-50 px-2 py-1.5 text-sky-900">
                        <input type="checkbox" className="mt-0.5" checked={esAbono(fila)} onChange={(e) => cambiar(i, { abono: e.target.checked })} />
                        <span>
                          <b>Es un abono</b>: este pago no cubre toda la factura.{" "}
                          {esAbono(fila) && (() => {
                            const total = Number(fila.total);
                            const resta = Math.max(0, total - mov.monto);
                            return resta > 0
                              ? <>Con este abono de {money2(mov.monto, mov.moneda)} <b>te van a faltar {money2(resta, mov.moneda)}</b> de {money2(total, mov.moneda)}. Cuando llegue otro pago de esta factura, identifícalo con el mismo folio y se descuenta solo. Finanzas lo ve en Recepción de abonos.</>
                              : <b className="text-amber-800">El pago cubre todo el total que pusiste: quita la palomita o revisa el total.</b>;
                          })()}
                        </span>
                      </label>
                    )}
                    </div>
                  )}
                  {fila.tipo === "nueva" && (
                    <div className="space-y-1.5">
                      {subirPara === i ? (
                        <div className="rounded-xl border border-slate-300 bg-white p-2">
                          <FacturaForm
                            modo="venta"
                            almacen={almacen}
                            today={today}
                            onGuardada={(_id, folio) => {
                              setSubirPara(null);
                              const nf = folio.trim().toUpperCase();
                              cambiar(i, { folio: nf, tipo: "" });
                              toast(`Factura ${folio} registrada en tu bitácora. Revisa la comisión e identifica el pago.`, "success");
                              // Al cerrarse el formulario la pagina se encoge: se regresa la vista a esta factura.
                              verFila.current = i;
                              // Solo se busca la que se acaba de subir; las demas conservan lo que ya capturaron.
                              void revisar([nf]);
                            }}
                          />
                          <button type="button" onClick={() => setSubirPara(null)} className="mt-1 text-xs text-slate-500 underline">Cerrar</button>
                        </div>
                      ) : (
                        <p className="text-xs text-slate-600">
                          <button type="button" onClick={() => setSubirPara(i)} className="rounded-md bg-brand-600 px-2.5 py-1 font-semibold text-white hover:bg-brand-700">Subir su PDF</button>{" "}
                          o identifica el pago así y queda apartado hasta que la subas.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {f?.venta_id && f.pagada && <p className="mt-1 pl-7 text-xs text-slate-500">Ya estaba marcada pagada: solo se liga este abono.</p>}
              {f?.venta_id && !f.pagada && k >= 0 && (
                <div className="mt-1 space-y-1.5 pl-7">
                  <label className="flex items-start gap-2 rounded-md bg-sky-50 px-2 py-1.5 text-xs text-sky-900">
                    <input type="checkbox" className="mt-0.5" checked={f.parcial} onChange={(e) => setFacturas((x) => x!.map((y, j) => (j === k ? { ...y, parcial: e.target.checked } : y)))} />
                    <span><b>Es {f.cobrado > 0 ? "otro abono" : "un abono parcial"}</b>: la factura todavía no se termina de pagar{f.cobrado > 0 ? ` (lleva ${Math.round(f.cobrado)}% cobrado)` : ""}. El abono se descuenta de lo que falta (sin poner porcentajes) y no se pide la comisión todavía.</span>
                  </label>
                  {f.parcial ? (
                    <p className="text-xs text-sky-800">
                      {f.monto && (f.moneda ?? "MXN") === mov.moneda ? (() => {
                        const total = f.monto;
                        const nuevo = Math.min(99.99, f.cobrado + (mov.monto / total) * 100);
                        return <><b>Se descuenta solo:</b> con este abono lleva <b>{Math.round(nuevo)}% cobrado</b> y falta <b>{money2(Math.max(0, total * (1 - nuevo / 100)), f.moneda ?? "MXN")}</b> con IVA (factura de {money2(total, f.moneda ?? "MXN")} con IVA). </>;
                      })() : <><b>Se descuenta solo</b> lo que paga este abono. </>}
                      Cuando llegue el último abono, identifícalo sin palomear esta casilla y la factura quedará pagada.
                    </p>
                  ) : (
                    f.anterior ? <p className="text-xs text-green-800">Con este pago la factura queda pagada completa y ya la puedes entregar en Recepción de facturas.</p> :
                    <>
                      <p className="text-xs text-green-800">Quedará pagada con fecha {new Date(`${mov.fecha}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" })}. Revisa la comisión (ya trae lo que capturaste):</p>
                      <ComisionEditor filas={f.filas} setFilas={(fs) => setFacturas((x) => x!.map((y, j) => (j === k ? { ...y, filas: fs } : y)))} moneda={f.moneda ?? "MXN"} />
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={otraFila} className="rounded-lg border border-dashed border-brand-400 bg-white px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50">+ Agregar otra factura</button>
        {porBuscar.length > 0 && <Button type="button" variant="secondary" onClick={() => revisar()} loading={buscando}>{vigentes.length ? `Revisar ${porBuscar.length === 1 ? "la factura nueva" : `las ${porBuscar.length} facturas nuevas`}` : "Revisar facturas"}</Button>}
      </div>

      {listas && (
        <div className="space-y-2">
          {suma > 0 && Math.abs(suma - mov.monto) >= 1 && !sinEncontrar.some(esAbono) && !vigentes.some((f) => f.parcial) && (
            <p className="text-xs text-amber-800">Las facturas suman {money2(suma, mov.moneda)} con IVA y el abono es de {money2(mov.monto, mov.moneda)}. Revisa que estén todas.</p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" onClick={tomar} loading={pend} disabled={faltaComision || faltaTipo.length > 0 || faltaTotal.length > 0 || faltaFecha.length > 0}>Identificar pago</Button>
            {faltaTipo.length > 0 && <span className="text-xs text-amber-800">Dime si {faltaTipo.map((f) => f.folio).join(", ")} es de antes de noviembre o de noviembre en adelante.</span>}
            {!faltaTipo.length && (faltaTotal.length > 0 || faltaFecha.length > 0) && <span className="text-xs text-amber-800">Pon la fecha (antes de noviembre) y el total neto (con IVA) de {[...new Set([...faltaFecha, ...faltaTotal].map((f) => f.folio))].join(", ")}.</span>}
            {faltaComision && (
              <span className="text-xs text-amber-800">
                Para marcarla pagada falta:{" "}
                {incompletas.slice(0, 4).map(({ folio, x }) => (x ? `${x.descripcion.slice(0, 40)} (${x.imp === "" ? "importe" : ""}${x.imp === "" && x.pct === "" ? " y " : ""}${x.pct === "" ? "% de comisión" : ""}${x.imp !== "" && x.pct !== "" ? "el envío es mayor que el importe" : ""})` : `${folio} no tiene artículos capturados`)).join(" · ")}
                . Si es un abono parcial, palomea la casilla.
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * La jefa de ventas, la gerente o el CEO identifican un pago a nombre de un vendedor (o de alguien
 * sin usuario). Si se eligen a si mismos, es su propio pago: sale el formulario completo del vendedor.
 * Si es un vendedor del portal, primero se revisan los folios en su bitacora: las de antes de noviembre
 * que no estan se registran ahi con fecha y total (pagadas o como abono) y ya las puede entregar en Recepcion.
 */
type FilaPara = { folio: string; tipo: "" | "anterior" | "nueva"; total: string; fecha: string; abono: boolean };
const filaParaVacia = (folio = ""): FilaPara => ({ folio, tipo: "", total: "", fecha: "", abono: false });

export function IdentificarPara({ mov, vendedores, onClose, uid, today, almacen, fijo }: { mov: MovConc; vendedores: { id: string; nombre: string }[]; onClose: () => void; uid?: string; today?: string; almacen?: boolean; /** Siempre a nombre del unico vendedor de la lista (bitacora de apoyo). */ fijo?: boolean }) {
  const router = useRouter();
  const [pend, start] = useTransition();
  const [quien, setQuien] = useState(fijo ? (vendedores[0]?.id ?? "") : "");
  const [otro, setOtro] = useState("");
  const [lista, setLista] = useState<FilaPara[]>([filaParaVacia()]);
  const [revisadas, setRevisadas] = useState<{ quien: string; facturas: FacturaBuscada[] } | null>(null);
  const [buscando, setBuscando] = useState(false);
  const sugeridos = foliosSugeridos(mov.descripcion);
  const folios = [...new Set(lista.map((f) => f.folio.trim().toUpperCase()).filter(Boolean))];
  const conUsuario = !!quien && quien !== "otro";
  const encontradas = revisadas && revisadas.quien === quien ? revisadas.facturas : null;
  const deFolio = (f: string) => encontradas?.find((x) => normF(x.folio) === normF(f));
  const sinRevisar = conUsuario && folios.some((f) => !deFolio(f));
  const noEstan = conUsuario ? lista.filter((f) => f.folio.trim() && deFolio(f.folio) && !deFolio(f.folio)!.venta_id) : [];
  const faltaTipo = noEstan.filter((f) => !f.tipo);
  const faltaDatos = noEstan.filter((f) => f.tipo === "anterior" && (!(Number(f.total) > 0) || !(f.fecha && f.fecha < "2026-11-01")));
  const listo = folios.length > 0 && (quien === "otro" ? otro.trim().length > 1 : !!quien) && !sinRevisar && !faltaTipo.length && !faltaDatos.length;
  const cambiar = (i: number, c: Partial<FilaPara>) => setLista((x) => x.map((y, j) => (j === i ? { ...y, ...c } : y)));
  const nombre = vendedores.find((v) => v.id === quien)?.nombre ?? "el vendedor";

  if (uid && quien === uid) {
    // Su propio pago: el mismo formulario que usan los vendedores (revisa facturas, pregunta las de antes de noviembre y la comision).
    return (
      <div className="w-full">
        <button type="button" onClick={() => setQuien("")} className="mt-2 text-xs text-slate-500 underline">← Cambiar a nombre de quién</button>
        <TomarPago mov={mov} onClose={() => { onClose(); router.refresh(); }} today={today} almacen={almacen} />
      </div>
    );
  }

  const revisar = async () => {
    if (!folios.length) return toast("Escribe el folio de la factura", "error");
    setBuscando(true);
    const r = await buscarFacturasAction(folios, quien);
    setBuscando(false);
    if (!r.ok) return toast(r.error, "error");
    setRevisadas({ quien, facturas: r.facturas });
  };
  const guardar = () =>
    start(async () => {
      const r = conUsuario
        ? await identificarParaAction({
            movId: mov.id,
            vendedor: quien,
            folios,
            anteriores: noEstan.filter((f, k, l) => f.tipo === "anterior" && l.findIndex((y) => normF(y.folio) === normF(f.folio)) === k).map((f) => ({ folio: f.folio.trim().toUpperCase(), total: Number(f.total), fecha: f.fecha })),
            parciales: noEstan.filter((f) => f.tipo === "anterior" && f.abono).map((f) => f.folio.trim().toUpperCase()),
            moneda: mov.moneda === "USD" ? "USD" : "MXN",
          })
        : await tomarPagoAction(mov.id, folios, { para: otro });
      if (!r.ok) return toast(r.error, "error");
      const pag = r.resultado.filter((x) => x.estado === "pagada").length;
      const com = r.resultado.filter((x) => x.estado === "falta_comision").length;
      const par = r.resultado.filter((x) => x.estado === "parcial").length;
      const pen = r.resultado.filter((x) => x.estado === "pendiente").length;
      toast([`Pago identificado`, pag && `${pag} factura(s) pagadas`, par && `${par} abono(s) parcial(es)`, com && `${com} esperan la comisión del vendedor`, pen && `${pen} esperan que suban su PDF`].filter(Boolean).join(" · "), "success");
      onClose();
      router.refresh();
    });
  return (
    <div className="mt-2 w-full space-y-3 rounded-xl border-2 border-slate-700 bg-slate-50 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold text-slate-900">Identificar este abono de {money2(mov.monto, mov.moneda)} a nombre de{fijo ? ` ${nombre}` : ":"}</p>
        <button type="button" onClick={onClose} className="text-xs text-slate-500 hover:underline">Cancelar</button>
      </div>
      {diasRestantes(mov.created_at) <= 0 && <p className="rounded-md bg-red-50 px-3 py-2 text-xs font-medium text-red-800">Ya pasaron los 7 días: la comisión baja 10% y se paga la siguiente quincena.</p>}
      {!fijo && <div className="flex flex-wrap gap-2">
        <select value={quien} onChange={(e) => setQuien(e.target.value)} className="rounded-md border border-slate-300 px-2 py-2 text-sm">
          <option value="">Elige al vendedor</option>
          {vendedores.map((v) => <option key={v.id} value={v.id}>{v.nombre}{v.id === uid ? " (yo)" : ""}</option>)}
          <option value="otro">Otro (sin usuario en el portal)</option>
        </select>
        {quien === "otro" && <input value={otro} onChange={(e) => setOtro(e.target.value)} maxLength={80} placeholder="Nombre del vendedor" className="rounded-md border border-slate-300 px-3 py-2 text-sm" />}
      </div>}
      {conUsuario && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Escribe los folios y dale <b>Revisar facturas</b>. Si una no está en la bitácora de {nombre} y es <b>de antes de noviembre</b>, pon su fecha y total neto: queda registrada y pagada, y la puede entregar en Recepción de facturas.
        </div>
      )}
      <ol className="space-y-1.5">
        {lista.map((f, i) => {
          const x = conUsuario && f.folio.trim() ? deFolio(f.folio) : undefined;
          return (
            <li key={i} className={`rounded-lg border bg-white p-2 ${x && !x.venta_id ? "border-amber-300" : x?.venta_id ? "border-green-300" : "border-slate-200"}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-5 text-right text-xs font-semibold text-slate-400">{i + 1}.</span>
                <input value={f.folio} onChange={(e) => cambiar(i, { folio: e.target.value.toUpperCase() })} onKeyDown={(e) => { if (e.key === "Enter" && conUsuario) { e.preventDefault(); void revisar(); } }} placeholder="Folio de la factura" aria-label={`Folio ${i + 1}`} className="w-48 rounded-md border border-slate-300 px-3 py-1.5 font-mono text-sm uppercase" />
                {x?.venta_id && <span className="text-xs"><b>En su bitácora</b>{x.cliente ? ` · ${x.cliente}` : ""}{x.monto != null ? ` · ${money2(x.monto, x.moneda ?? "MXN")}` : ""}{x.pagada ? " · ya estaba pagada" : ""}</span>}
                {lista.length > 1 && <button type="button" onClick={() => setLista((l) => l.filter((_, j) => j !== i))} className="ml-auto rounded px-1.5 text-slate-400 hover:text-red-700" aria-label="Quitar">✕</button>}
              </div>
              {x && !x.venta_id && (
                <div className="mt-2 space-y-2 pl-7 text-xs">
                  <p className="text-amber-800">No está en la bitácora de {nombre}. ¿De cuándo es la factura?</p>
                  <div className="flex flex-wrap gap-2">
                    {([["anterior", "Antes de noviembre"], ["nueva", "De noviembre en adelante"]] as const).map(([t, txt]) => (
                      <button key={t} type="button" onClick={() => cambiar(i, { tipo: t })} className={`rounded-full border px-3 py-1 font-semibold ${f.tipo === t ? "border-brand-600 bg-brand-600 text-white" : "border-slate-300 bg-white text-slate-700 hover:border-brand-500"}`}>{txt}</button>
                    ))}
                  </div>
                  {f.tipo === "anterior" && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-slate-700">
                      <label className="flex items-center gap-2">Fecha de la factura<input type="date" max="2026-10-31" value={f.fecha} onChange={(e) => cambiar(i, { fecha: e.target.value })} className={`rounded-md border px-2 py-1.5 text-sm ${f.fecha && f.fecha >= "2026-11-01" ? "border-red-400 bg-red-50" : "border-slate-300"}`} aria-label={`Fecha de ${f.folio}`} /></label>
                      <label className="flex items-center gap-2">Total neto (con IVA)<input type="number" min={0} step="0.01" value={f.total} onChange={(e) => cambiar(i, { total: e.target.value })} className="w-32 rounded-md border border-slate-300 px-2 py-1.5 text-right text-sm" placeholder="0.00" aria-label={`Total de ${f.folio}`} /></label>
                      <label className="flex items-center gap-2 rounded-md bg-sky-50 px-2 py-1 text-sky-900"><input type="checkbox" checked={f.abono} onChange={(e) => cambiar(i, { abono: e.target.checked })} /><span><b>Es un abono</b>: este pago no cubre toda la factura</span></label>
                    </div>
                  )}
                  {f.tipo === "nueva" && <p className="text-slate-600">Esa se sube con su PDF. Identifica el pago así: queda apartado y se liga solo cuando {nombre} la suba a su bitácora.</p>}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setLista((x) => [...x, filaParaVacia()])} className="rounded-lg border border-dashed border-slate-400 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700">+ Agregar otra factura</button>
        {sinRevisar && <Button type="button" variant="secondary" onClick={() => void revisar()} loading={buscando}>Revisar facturas</Button>}
      </div>
      {sugeridos.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
          En la descripción viene:
          {sugeridos.map((x) => <button key={x} type="button" onClick={() => setLista((l) => (l.some((y) => normF(y.folio) === normF(x)) ? l : !l[l.length - 1].folio.trim() ? [...l.slice(0, -1), filaParaVacia(x)] : [...l, filaParaVacia(x)]))} className="rounded-full border border-slate-300 bg-white px-2 py-0.5 font-mono">+ {x}</button>)}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={guardar} loading={pend} disabled={!listo}>Identificar pago</Button>
        {sinRevisar && folios.length > 0 && <span className="text-xs text-amber-800">Primero dale «Revisar facturas».</span>}
        {!sinRevisar && faltaTipo.length > 0 && <span className="text-xs text-amber-800">Dime si {faltaTipo.map((f) => f.folio).join(", ")} es de antes de noviembre o de noviembre en adelante.</span>}
        {!sinRevisar && !faltaTipo.length && faltaDatos.length > 0 && <span className="text-xs text-amber-800">Pon la fecha (antes de noviembre) y el total neto de {faltaDatos.map((f) => f.folio).join(", ")}.</span>}
      </div>
    </div>
  );
}
