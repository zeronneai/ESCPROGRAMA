"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useState } from "react";
import { conteoInventarioAction, hayInventarioPegatronAction, ligarAutomaticoPegatronAction, ligarPartePegatronAction, pedirConCantidadPegatronAction } from "@/actions/pegatron";
import { toast } from "@/components/feedback-global";
import { Button } from "@/components/ui";
import type { InventarioPeg } from "@/lib/pegatron-inventario";
import type { FilaRecuento } from "@/lib/pegatron-recuento";
import { useOcupado } from "@/lib/use-ocupado";

const fmt = (n: number) => n.toLocaleString("es-MX", { maximumFractionDigits: 3 });
const fecha = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "");

/** Tabla: cuanto se acumula de cada articulo por pedir. El comprador pone cuanto hay en inventario o lo marca pedido. */
export function RecuentoPegatron({ filas, comprador, puedeLigar = false, linea, inventario, resueltos = false }: { filas: FilaRecuento[]; comprador: boolean; /** Ya pedidos o del inventario (falta facturar): sin botones de pedir. */ resueltos?: boolean; /** Jefa o comprador: ligar el numero de parte con nuestros codigos. */ puedeLigar?: boolean; linea: boolean; /** Nuestros codigos ligados y cuanto hay al momento (corte de Microsip - lo facturado + lo recibido). */ inventario?: InventarioPeg | null }) {
  const router = useRouter();
  const { correr, es, alguno } = useOcupado();
  // Cuanto hay (lo escribe el comprador; si el sistema lo sabe, ya viene puesto).
  const [hay, setHay] = useState<Record<string, string>>({});
  const key = (f: FilaRecuento) => f.key;
  const [ligando, setLigando] = useState<Record<string, string | undefined>>({});
  const [factorTxt, setFactorTxt] = useState<Record<string, string>>({});
  const [conteo, setConteo] = useState<{ clave: string; v: string } | null>(null);
  const guardarConteo = (clave: string, quitar = false) =>
    correr(`${clave}:conteo`, async () => {
      const v = quitar ? null : Number(conteo?.v ?? "");
      if (!quitar && !(v! >= 0 && conteo?.v !== "")) return void toast("Escribe cuántos hay", "error");
      const r = await conteoInventarioAction(clave, v);
      if (!r.ok) return void toast(r.error, "error");
      toast(quitar ? `${clave}: vuelve a lo del kárdex` : `${clave}: inventario corregido a ${fmt(v!)}`, "success");
      setConteo(null);
      router.refresh();
    });
  const ligar = (f: FilaRecuento) =>
    correr(`${key(f)}:ligar`, async () => {
      const fx = factorTxt[key(f)];
      const r = await ligarPartePegatronAction(f.parte ?? f.articulo, ligando[key(f)] ?? "", fx === undefined || fx === "" ? null : Number(fx));
      if (!r.ok) return void toast(r.error, "error");
      toast(`Listo: ${f.parte ?? f.articulo} quedó ligado. La próxima vez sale solo.`, "success");
      setLigando((x) => ({ ...x, [key(f)]: undefined }));
      router.refresh();
    });

  // Ya lo pedi: se pregunta cuantos (por cada codigo nuestro) y queda pendiente de recibir.
  // Lo pedido va en NUESTRA unidad (piezas), como lo pide el comprador al proveedor; es lo que suma al llegar.
  const [pidiendo, setPidiendo] = useState<{ k: string; cant: Record<string, string>; unidad: string | null } | null>(null);
  const pedir = (f: FilaRecuento, claves: string[]) =>
    correr(`${key(f)}:pedir`, async () => {
      const lista = claves.length ? claves : [""];
      const items = lista.map((c) => ({ clave: c || null, cantidad: Number(pidiendo?.cant[c] ?? "") })).filter((i) => i.cantidad > 0);
      if (!items.length) return void toast("Pon cuántos pediste", "error");
      const r = await pedirConCantidadPegatronAction({ lineas: f.lineas, items, articulo: f.articulo, parte: f.parte, unidad: pidiendo?.unidad ?? null });
      if (!r.ok) return void toast(r.error, "error");
      toast(`Pedido: ${f.articulo} (${items.map((i) => `${fmt(i.cantidad)}${i.clave ? ` de ${i.clave}` : ""}`).join(", ")}). Queda pendiente de recibir.`, "success");
      setPidiendo(null);
      router.refresh();
    });
  const surtir = (f: FilaRecuento, pide: number) =>
    correr(`${key(f)}:hay`, async () => {
      const v = Number(hay[key(f)] ?? "");
      if (!(v > 0)) return void toast(`Escribe cuántos hay de ${f.articulo}`, "error");
      const cl = inventario?.[key(f)]?.claves ?? [];
      const r = await hayInventarioPegatronAction(f.lineas, true, v, cl.length === 1 ? cl[0] : null, inventario?.[key(f)]?.factor ?? 1);
      if (!r.ok) return void toast(r.error, "error");
      toast(r.falta > 0 ? `${f.articulo}: se surten ${fmt(r.surtido)} del inventario y faltan ${fmt(r.falta)} por pedir` : `${f.articulo}: se surte todo del inventario (${fmt(Math.min(v, pide))})`, "success");
      setHay((h) => ({ ...h, [key(f)]: "" }));
      router.refresh();
    });

  // Ligar en automatico los numeros de parte sin codigo nuestro (por el nombre en el catalogo).
  const sinLigar = filas.filter((f) => f.parte && !(inventario?.[key(f)]?.claves.length));
  const [noLigados, setNoLigados] = useState<{ parte: string; como: string }[]>([]);
  const ligarTodos = () =>
    correr("auto:ligar", async () => {
      const r = await ligarAutomaticoPegatronAction(sinLigar.map((f) => f.parte!));
      if (!r.ok) return void toast(r.error, "error");
      const ok = r.filas.filter((x) => x.clave);
      setNoLigados(r.filas.filter((x) => !x.clave));
      toast(ok.length ? `Se ligaron ${ok.length} código${ok.length > 1 ? "s" : ""} en automático${r.filas.length > ok.length ? `; ${r.filas.length - ok.length} quedan para ligar a mano` : ""}.` : "No encontré su clave ESC- en el catálogo; lígalos a mano.", ok.length ? "success" : "error");
      router.refresh();
    });
  // Guardar de un jalon todo lo que se escribio en "¿Cuantos hay?".
  const conValor = filas.filter((f) => Number(hay[key(f)] ?? "") > 0);
  const guardarTodos = () =>
    correr("todos:hay", async () => {
      let bien = 0;
      const mal: string[] = [];
      for (const f of conValor) {
        const v = Number(hay[key(f)] ?? "");
        const cl = inventario?.[key(f)]?.claves ?? [];
        const r = await hayInventarioPegatronAction(f.lineas, true, v, cl.length === 1 ? cl[0] : null, inventario?.[key(f)]?.factor ?? 1);
        if (r.ok) {
          bien++;
          setHay((h) => ({ ...h, [key(f)]: "" }));
        } else mal.push(`${f.parte ?? f.articulo}: ${r.error}`);
      }
      if (bien) toast(`Se guardó lo que hay de ${bien} artículo${bien > 1 ? "s" : ""}.`, "success");
      if (mal.length) toast(`No se guardaron ${mal.length}: ${mal.slice(0, 3).join(" · ")}`, "error");
      router.refresh();
    });

  if (!filas.length && resueltos) return null;
  if (!filas.length) return <p className="rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm font-medium text-green-800">✓ No hay artículos por pedir en esta sección.</p>;
  return (
    <div className="space-y-2">
    {!resueltos && (puedeLigar || comprador) && (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
        {puedeLigar && (
          <Button type="button" variant="secondary" loading={es("auto:ligar")} disabled={!sinLigar.length || (alguno && !es("auto:ligar"))} onClick={() => void ligarTodos()}>
            🔗 Ligar códigos en automático{sinLigar.length ? ` (${sinLigar.length})` : ": ya están todos"}
          </Button>
        )}
        {comprador && (
          <Button type="button" loading={es("todos:hay")} disabled={!conValor.length || (alguno && !es("todos:hay"))} onClick={() => void guardarTodos()} className="bg-green-600 hover:bg-green-700">
            💾 Guardar lo que hay de todos ({conValor.length})
          </Button>
        )}
        <span className="text-xs text-slate-500">
          {puedeLigar && sinLigar.length > 0 ? "Liga cada número de parte con nuestra clave ESC- que tiene el mismo artículo en el catálogo. " : ""}
          {comprador ? (conValor.length ? "Se guardan todos los renglones donde escribiste cuántos hay." : "Escribe cuántos hay en los renglones y guárdalos todos juntos con el botón verde.") : ""}
        </span>
        {noLigados.length > 0 && (
          <p className="w-full text-xs text-amber-800">Para ligar a mano: {noLigados.map((x) => `${x.parte} (${x.como.toLowerCase()})`).join(" · ")}</p>
        )}
      </div>
    )}
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-3 py-2 text-left">Artículo</th>
            <th className="px-3 py-2 text-right">{resueltos ? "Cantidad" : "Total por pedir"}</th>
            {inventario && <th className="px-3 py-2 text-left">Nuestro código · inventario al momento</th>}
            <th className="px-3 py-2 text-left">Órdenes</th>
            <th className="px-3 py-2 text-left">Entrega más próxima</th>
            {comprador && !resueltos && <th className="px-3 py-2 text-left">¿Cuántos hay?</th>}
            {(comprador || resueltos) && <th className="px-3 py-2" />}
          </tr>
        </thead>
        <tbody>
          {filas.map((f) => {
            const k = key(f);
            const lig = inventario?.[k];
            // Nuestro inventario va en piezas; Pegatron puede pedir en otra unidad (ej. paquete de 36).
            const factor = lig?.factor && lig.factor > 0 ? lig.factor : 1;
            const totalPz = lig?.items.length ? lig.items.reduce((a, i) => a + Math.max(0, i.existencia), 0) : null;
            const totalInv = totalPz != null ? Math.floor((totalPz / factor) * 1000) / 1000 : null;
            const uPeg = (f.cantidades[0]?.unidad ?? "").toLowerCase();
            const enPeg = (pz: number) => fmt(Math.floor((Math.max(0, pz) / factor) * 100) / 100);
            const inv = totalInv != null ? { existencia: Math.floor(totalInv), um: lig!.items[0]?.um ?? null } : undefined;
            const pide = f.cantidades.reduce((a, c) => a + c.total, 0);
            const editando = ligando[k] !== undefined;
            const unidad = f.cantidades[0]?.unidad ?? "";
            const valor = hay[k] ?? "";
            const n = Number(valor);
            const ocupadoAqui = es(`${k}:pedir`) || es(`${k}:hay`);
            return (
              <tr key={k} className={`border-t border-slate-100 align-top ${ocupadoAqui ? "bg-brand-50/40" : ""}`}>
                <td className="max-w-[340px] px-3 py-2">
                  <p className="font-medium text-slate-900">{f.articulo}</p>
                  {f.parte && <p className="text-[11px] text-slate-500">Parte Pegatron: {f.parte}</p>}
                  {linea && !f.clave && <p className="text-[11px] text-amber-700">Sin clave ESC-: no se puede sumar en planeación</p>}
                  {f.apartado > 0 && <p className="text-[11px] font-semibold text-green-700">Ya hay {fmt(f.apartado)} {unidad.toLowerCase()} del inventario; esto es lo que falta</p>}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right font-bold tabular-nums text-brand-800">
                  {f.cantidades.map((c) => <span key={c.unidad} className="block">{fmt(c.total)} <span className="text-xs font-medium text-slate-500">{c.unidad}</span></span>)}
                </td>
                {inventario && (
                  <td className="min-w-[230px] px-3 py-2 text-xs">
                    {editando ? (
                      <div className="space-y-1">
                        <input
                          autoFocus
                          value={ligando[k] ?? ""}
                          onChange={(e) => setLigando((x) => ({ ...x, [k]: e.target.value.toUpperCase() }))}
                          onKeyDown={(e) => { if (e.key === "Enter") void ligar(f); if (e.key === "Escape") setLigando((x) => ({ ...x, [k]: undefined })); }}
                          placeholder="ESC-TMA-4040, ESC-TMV-4040"
                          className="w-full rounded-md border border-brand-300 px-2 py-1.5 font-mono text-xs uppercase"
                          aria-label={`Nuestro código para ${f.articulo}`}
                        />
                        <p className="text-[10px] text-slate-500">Si son varios (ej. colores), sepáralos con coma.</p>
                        <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
                          Piezas nuestras por cada {uPeg || "unidad"} de Pegatron
                          <input type="number" min={0} step="any" value={factorTxt[k] ?? String(factor)} onChange={(e) => setFactorTxt((x) => ({ ...x, [k]: e.target.value }))} className="w-16 rounded border border-slate-300 px-1.5 py-0.5 text-right text-xs" aria-label="Piezas por unidad de Pegatron" />
                        </label>
                        <div className="flex gap-1.5">
                          <Button type="button" className="px-2.5 py-1 text-xs" loading={es(`${k}:ligar`)} onClick={() => void ligar(f)}>Guardar</Button>
                          <button type="button" onClick={() => setLigando((x) => ({ ...x, [k]: undefined }))} className="px-1.5 text-slate-500 underline">Cancelar</button>
                        </div>
                      </div>
                    ) : lig?.items.length ? (
                      <div className="space-y-0.5">
                        {lig.items.map((i) => (
                          <div key={i.clave}>
                            <p className="flex items-baseline justify-between gap-2">
                              <span className="min-w-0 truncate" title={i.nombre ?? ""}><span className="font-mono font-semibold text-slate-800">{i.clave}</span>{i.nombre ? <span className="text-slate-500"> · {i.nombre.slice(0, 32)}</span> : null}</span>
                              {conteo?.clave === i.clave ? (
                                <span className="flex shrink-0 items-center gap-1">
                                  <input autoFocus type="number" min={0} step="any" value={conteo.v} onChange={(e) => setConteo({ clave: i.clave, v: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") void guardarConteo(i.clave); if (e.key === "Escape") setConteo(null); }} className="w-16 rounded border border-brand-300 px-1.5 py-0.5 text-right text-xs" aria-label={`Inventario de ${i.clave}`} />
                                  <Button type="button" className="px-2 py-0.5 text-[11px]" loading={es(`${i.clave}:conteo`)} onClick={() => void guardarConteo(i.clave)}>OK</Button>
                                </span>
                              ) : puedeLigar ? (
                                <button type="button" title="Corregir cuánto hay (en piezas nuestras)" onClick={() => setConteo({ clave: i.clave, v: String(Math.max(0, i.existencia)) })} className={`shrink-0 rounded px-1 font-bold tabular-nums hover:bg-brand-50 hover:underline ${i.existencia > 0 ? "text-slate-900" : "text-red-700"}`}>{fmt(Math.max(0, i.existencia))}{factor !== 1 ? <span className="font-normal text-slate-500"> pz = </span> : null}{factor !== 1 ? `${enPeg(i.existencia)} ${uPeg}` : ""} ✎</button>
                              ) : (
                                <span className={`shrink-0 font-bold tabular-nums ${i.existencia > 0 ? "text-slate-900" : "text-red-700"}`}>{fmt(Math.max(0, i.existencia))}{factor !== 1 ? <span className="font-normal text-slate-500"> pz = </span> : null}{factor !== 1 ? `${enPeg(i.existencia)} ${uPeg}` : ""}</span>
                              )}
                            </p>
                            {!!i.alias?.length && <p className="text-[10px] text-slate-500">Clave Pegatron en el kárdex: <span className="font-mono">{i.alias.join(", ")}</span> (ya va sumada)</p>}
                            {i.contado_at && (
                              <p className="text-[10px] text-violet-700">
                                Corregido a mano {new Date(i.contado_at).toLocaleDateString("es-MX", { day: "numeric", month: "short" })}{i.contado_por ? ` por ${i.contado_por}` : ""}
                                {puedeLigar && <button type="button" onClick={() => void guardarConteo(i.clave, true)} className="ml-1 underline">volver al kárdex</button>}
                              </p>
                            )}
                          </div>
                        ))}
                        {(lig.items.length > 1 || factor !== 1) && <p className="flex justify-between border-t border-slate-100 pt-0.5 font-semibold"><span>Total</span><span className="tabular-nums">{fmt(totalPz!)}{factor !== 1 ? ` pz = ${enPeg(totalPz!)} ${uPeg}` : ""}</span></p>}
                        {factor !== 1 && <p className="text-[10px] text-slate-500">1 {uPeg || "unidad"} de Pegatron = {fmt(factor)} piezas nuestras</p>}
                        <p className={`font-semibold ${totalInv! >= pide ? "text-green-700" : totalInv! > 0 ? "text-amber-700" : "text-red-700"}`}>{totalInv! >= pide ? "Sí alcanza" : totalInv! > 0 ? "No alcanza todo" : "Sin existencia"}</p>
                        {puedeLigar && <button type="button" onClick={() => setLigando((x) => ({ ...x, [k]: lig.claves.join(", ") }))} className="text-[11px] text-brand-700 underline">Cambiar código o conversión</button>}
                      </div>
                    ) : (
                      <div className="space-y-0.5">
                        <p className="text-slate-400">{lig?.claves.length ? `${lig.claves.join(", ")}: no está en el kárdex` : "Sin código nuestro ligado"}</p>
                        {puedeLigar && <button type="button" onClick={() => setLigando((x) => ({ ...x, [k]: lig?.claves.join(", ") ?? "" }))} className="rounded-md border border-brand-300 bg-brand-50 px-2 py-1 font-semibold text-brand-800 hover:bg-brand-100">+ Poner nuestro código</button>}
                      </div>
                    )}
                  </td>
                )}
                <td className="px-3 py-2 text-xs">
                  {f.ocs.map((o) => <Link key={o.id} href={`/pedidos-pegatron/${o.id}`} className="mr-2 inline-block text-brand-700 underline">{o.po}</Link>)}
                </td>
                <td className="whitespace-nowrap px-3 py-2 tabular-nums">{fecha(f.entrega)}</td>
                {comprador && !resueltos && (
                  <td className="whitespace-nowrap px-3 py-2">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={valor}
                        placeholder={inv ? String(Math.max(0, Math.min(inv.existencia, pide))) : "0"}
                        onChange={(e) => setHay((h) => ({ ...h, [k]: e.target.value }))}
                        onKeyDown={(e) => { if (e.key === "Enter") void surtir(f, pide); }}
                        disabled={ocupadoAqui}
                        aria-label={`Cuántos hay de ${f.articulo}`}
                        className="w-20 rounded-md border border-slate-300 px-2 py-1.5 text-right text-sm"
                      />
                      <span className="text-xs text-slate-500">{unidad.toLowerCase()}</span>
                      {inv && !valor && inv.existencia > 0 && (
                        <button type="button" onClick={() => setHay((h) => ({ ...h, [k]: String(Math.min(inv.existencia, pide)) }))} className="text-[11px] text-brand-700 underline">usar {fmt(Math.min(inv.existencia, pide))}</button>
                      )}
                    </div>
                    {n > 0 && <p className={`mt-0.5 text-[11px] font-medium ${n >= pide ? "text-green-700" : "text-amber-700"}`}>{n >= pide ? "Alcanza: se surte todo" : `Faltan ${fmt(pide - n)} por pedir`}</p>}
                  </td>
                )}
                {resueltos && (
                  <td className="px-3 py-2 text-right">
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {!!f.pedidos && <span className="rounded-full bg-brand-100 px-2.5 py-1 text-xs font-semibold text-brand-800">✓ Pedido{f.pedidos > 1 ? ` (${f.pedidos})` : ""}</span>}
                      {!!f.deInventario && <span className="rounded-full bg-green-100 px-2.5 py-1 text-xs font-semibold text-green-800">✓ Del inventario{f.deInventario > 1 ? ` (${f.deInventario})` : ""}</span>}
                      <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">Falta facturar</span>
                    </div>
                  </td>
                )}
                {comprador && !resueltos && (
                  <td className="px-3 py-2 text-right">
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button type="button" variant="secondary" loading={es(`${k}:hay`)} disabled={alguno && !es(`${k}:hay`)} onClick={() => void surtir(f, pide)} className="border-green-300 bg-green-50 text-green-800 hover:bg-green-100">
                        Hay en inventario
                      </Button>
                      <Button type="button" variant="secondary" disabled={alguno} onClick={() => setPidiendo(pidiendo?.k === k ? null : { k, unidad: lig?.claves.length ? (lig.items[0]?.um ?? "PZ") : (unidad || null), cant: (lig?.claves.length ?? 0) > 1 ? {} : { [lig?.claves[0] ?? ""]: String(lig?.claves.length ? Math.round(pide * factor * 1000) / 1000 : pide) } })}>
                        {f.apartado > 0 ? "Ya pedí lo que falta" : "Ya lo pedí"}
                      </Button>
                    </div>
                    {pidiendo?.k === k && (
                      <div className="mt-2 space-y-1.5 rounded-lg border border-brand-200 bg-brand-50/60 p-2 text-left text-xs">
                        <p className="font-semibold text-slate-700">¿Cuántos pediste? <span className="font-normal text-slate-500">(como se lo pediste al proveedor{lig?.claves.length ? `, en ${(lig.items[0]?.um ?? "piezas").toLowerCase()} nuestras` : ""})</span></p>
                        {lig?.claves.length && factor !== 1 ? <p className="text-[10px] text-slate-500">Pegatron pide {fmt(pide)} {uPeg} = {fmt(Math.round(pide * factor * 1000) / 1000)} piezas nuestras. Cámbialo si pediste otra cantidad.</p> : null}
                        {(lig?.claves.length ? lig.claves : [""]).map((c) => (
                          <label key={c || "x"} className="flex items-center justify-between gap-2">
                            <span className="min-w-0 truncate font-mono">{c || f.articulo}</span>
                            <input type="number" min={0} step="any" autoFocus={c === (lig?.claves[0] ?? "")} value={pidiendo.cant[c] ?? ""} onChange={(e) => setPidiendo({ ...pidiendo, cant: { ...pidiendo.cant, [c]: e.target.value } })} onKeyDown={(e) => { if (e.key === "Enter") void pedir(f, lig?.claves ?? []); }} className="w-20 rounded border border-slate-300 px-1.5 py-1 text-right text-sm" aria-label={`Cuántos pediste de ${c || f.articulo}`}/>
                            <span className="w-8 text-[10px] text-slate-500">{(pidiendo.unidad ?? "").toLowerCase()}</span>
                          </label>
                        ))}
                        {!lig?.claves.length && <p className="text-[10px] text-amber-700">Sin código nuestro ligado: queda el pendiente, pero al llegar no suma al inventario.</p>}
                        <div className="flex justify-end gap-1.5">
                          <button type="button" onClick={() => setPidiendo(null)} className="px-1.5 text-slate-500 underline">Cancelar</button>
                          <Button type="button" className="px-2.5 py-1 text-xs" loading={es(`${k}:pedir`)} onClick={() => void pedir(f, lig?.claves ?? [])}>Guardar pedido</Button>
                        </div>
                      </div>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
    </div>
  );
}
