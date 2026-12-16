"use client";

import { useEffect, useRef, useState } from "react";
import { buscarPoPegatronAction, clienteFacturaAction, crearSalidaAction, facturaAnteriorAction, folioUsadoAction, ventaDesdeFacturaAction, verificarClavesAction, type ClienteFactura, type FacturaAnterior, type FolioUsado } from "@/actions/almacen";
import { CustomerLookup, useRun } from "@/components/ops-ui";
import { Alert, Button, Card, Field, Input, Select, Spinner } from "@/components/ui";
import { leerFacturaXml, type FacturaLeida } from "@/lib/factura-lector";
import { repartirEnvio } from "@/components/ventas/comision-editor";
import { leerFacturaPdf } from "@/lib/pdf-cliente";

type Linea = { clave: string; descripcion: string; unidad: string; cantidad: string; precio?: number | null; descuentoPct?: number | null; importe?: number | null; comision?: string; envio?: string };
const mx = (n: number) => n.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
type Cliente = { nombre: string; razon: string; rfc: string; direccion: string; telefono: string };
type Cobro = { total: string; moneda: "MXN" | "USD"; pago: "contado" | "credito"; dias: string; tc: string; sub: string; subLeido?: boolean };
/** Lo que se leyo del archivo queda fijo; solo se escribe lo que no se pudo leer. */
type Fijo = {
  folio: boolean; fecha: boolean; nombre: boolean; razon: boolean; rfc: boolean; direccion: boolean; telefono: boolean;
  total: boolean; moneda: boolean; pago: boolean; dias: boolean; lineas: boolean; clave: boolean[]; cant: boolean[];
};
const SIN_FIJO: Fijo = { folio: false, fecha: false, nombre: false, razon: false, rfc: false, direccion: false, telefono: false, total: false, moneda: false, pago: false, dias: false, lineas: false, clave: [], cant: [] };
const FIJO_CLS = "cursor-not-allowed !bg-slate-100 !text-slate-700 focus:!ring-0";
const FALTA_CLS = "!border-amber-400 !bg-amber-50";

const leerPdf = leerFacturaPdf;

/** El XML manda (dato fiscal exacto); el PDF completa lo que el XML no trae (direccion, telefono, nombre comercial). */
function combinar(xml: FacturaLeida | null, pdf: FacturaLeida | null): FacturaLeida | null {
  if (!xml) return pdf;
  if (!pdf) return xml;
  const out = { ...pdf } as Record<string, unknown>;
  for (const [k, val] of Object.entries(xml)) if (val !== null && val !== undefined && !(Array.isArray(val) && !val.length)) out[k] = val;
  out.direccion = pdf.direccion ?? xml.direccion;
  out.avisos = xml.avisos;
  return out as unknown as FacturaLeida;
}

const sumarDias = (fecha: string, dias: number) => {
  const d = new Date(`${fecha}T12:00:00`);
  d.setDate(d.getDate() + dias);
  return d.toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" });
};

/**
 * Subir factura: se lee el folio, el cliente, la cobranza y los articulos ESC-...; el usuario revisa y corrige.
 * modo "entrega": solo se manda a almacen. modo "venta" (vendedor): se registra la venta, se da de alta o
 * completa el cliente y, si hay articulos del catalogo, tambien se manda a almacen.
 */
/** onGuardada: si se usa dentro de otra pantalla (ej. Conciliaciones), en vez de abrir la venta se avisa con su id y folio. */
/**
 * sencillo: para quien casi no usa la computadora (portal sencillo). Un cuadro grande rojo "Sube tu PDF" que se
 * pone verde al leerlo, sin comisiones ni envios, y el boton de guardar grande. onLeida avisa el folio leido.
 */
export function FacturaForm({ modo = "entrega", today, cliente = null, almacen = true, por = null, onGuardada, sencillo = false, onLeida, textoGuardar, volverA }: { modo?: "entrega" | "venta"; today?: string; cliente?: { id: string; nombre: string } | null; almacen?: boolean; por?: { id: string; nombre: string } | null; onGuardada?: (ventaId: string, folio: string) => void; sencillo?: boolean; onLeida?: (folio: string) => void; textoGuardar?: string; /** A donde ir despues de guardar (ej. la bitacora de apoyo). */ volverA?: string }) {
  const venta = modo === "venta";
  const [pdf, setPdf] = useState<File | null>(null);
  const [xml, setXml] = useState<File | null>(null);
  const leidos = useRef<{ pdf: FacturaLeida | null; xml: FacturaLeida | null }>({ pdf: null, xml: null });
  const [leyendo, setLeyendo] = useState(false);
  const [leida, setLeida] = useState(false);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [v, setV] = useState({ folio: "", fecha: "", cliente: "", vendedor: "", notas: "", uuid: "", comentarios: "", pedido: "" });
  const [lineas, setLineas] = useState<Linea[]>([]);
  const [catalogo, setCatalogo] = useState<Record<string, string>>({});
  const [dup, setDup] = useState<{ folio: string; usado: FolioUsado; mensaje: string } | null>(null);
  // Factura de antes de noviembre que ya estaba en la bitacora (solo folio y total): el PDF se liga a esa.
  const [ant, setAnt] = useState<FacturaAnterior | null>(null);
  const [cli, setCli] = useState<Cliente>({ nombre: "", razon: "", rfc: "", direccion: "", telefono: "" });
  // Domicilio de entrega de la factura: se registra como sucursal del cliente.
  const [entrega, setEntrega] = useState<{ nombre: string; direccion: string; usar: boolean } | null>(null);
  const [match, setMatch] = useState<ClienteFactura | null>(null);
  const [elegido, setElegido] = useState<{ id: string; nombre: string } | null>(cliente);
  const [cambiar, setCambiar] = useState(false);
  // Envio incluido en los articulos (se resta del importe para la comision).
  const [envioModo, setEnvioModo] = useState<"no" | "total" | "articulo">("no");
  const [envioTotal, setEnvioTotal] = useState("");
  const repartir = (t: string) => {
    setEnvioTotal(t);
    setLineas((x) => {
      const rep = repartirEnvio(x.map((y) => y.importe ?? 0), Number(t || 0));
      return x.map((y, i) => ({ ...y, envio: rep[i] ? String(rep[i]) : "" }));
    });
  };
  const [cobro, setCobro] = useState<Cobro>({ total: "", moneda: "MXN", pago: "contado", dias: "", tc: "", sub: "" });
  const [fijo, setFijo] = useState<Fijo>(SIN_FIJO);
  const [confirmado, setConfirmado] = useState(false);
  const { run, busy, notice, setNotice, router } = useRun();
  const pdfRef = useRef<HTMLInputElement>(null);
  const xmlRef = useRef<HTMLInputElement>(null);

  const [arrastrando, setArrastrando] = useState(false);
  // Si sueltan el archivo fuera del cuadro, que el navegador no lo abra y se pierda la captura.
  useEffect(() => {
    const no = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes("Files")) e.preventDefault();
    };
    window.addEventListener("dragover", no);
    window.addEventListener("drop", no);
    return () => {
      window.removeEventListener("dragover", no);
      window.removeEventListener("drop", no);
    };
  }, []);

  async function soltar(files: FileList | null) {
    setArrastrando(false);
    const list = Array.from(files ?? []);
    const esXml = (f: File) => /\.xml$/i.test(f.name) || /xml/.test(f.type);
    const esPdf = (f: File) => /\.pdf$/i.test(f.name) || f.type === "application/pdf";
    const x = list.find(esXml);
    const p = list.find(esPdf);
    if (!x && !p) return setNotice({ tone: "error", text: "Suelta el PDF (o el XML) de la factura." });
    if (p) await elegir("pdf", p);
    if (x) await elegir("xml", x);
  }

  async function revisarFolio(folio: string) {
    const f = folio.trim();
    if (!f) { setAnt(null); return setDup(null); }
    const [r, a] = await Promise.all([folioUsadoAction(f), venta ? facturaAnteriorAction(f, por?.id ?? null) : Promise.resolve(null)]);
    setDup(r.usado && r.mensaje ? { folio: f, usado: r.usado, mensaje: r.mensaje } : null);
    setAnt(a);
  }

  async function buscarCliente(c: Cliente) {
    if (!venta || !(c.rfc || c.nombre || c.razon)) return setMatch(null);
    setMatch(await clienteFacturaAction(c.rfc, c.nombre, c.razon));
  }

  async function aplicar(f: FacturaLeida, fuente: string) {
    setV((s) => ({ ...s, folio: f.folio ?? s.folio, fecha: f.fecha ?? s.fecha, cliente: f.cliente ?? s.cliente, vendedor: f.vendedor ?? s.vendedor, uuid: f.uuid ?? s.uuid, pedido: s.pedido || f.ordenCompra || "" }));
    const ls = f.lineas.map((l) => ({ clave: l.clave ?? "", descripcion: l.descripcion, unidad: l.unidad ?? "", cantidad: l.cantidad != null ? String(l.cantidad) : "", precio: l.precio ?? null, descuentoPct: l.descuentoPct ?? null, importe: l.importe ?? null }));
    setLineas(ls);
    setAvisos(f.avisos.map((a) => `${fuente}: ${a}`));
    const c: Cliente = {
      nombre: f.nombreComercial ?? f.razonSocial ?? "",
      razon: f.razonSocial ?? "",
      rfc: f.rfc ?? "",
      direccion: f.direccion ?? "",
      telefono: f.telefono ?? "",
    };
    setCli(c);
    setEntrega(f.entrega ? { nombre: f.entrega.nombre ?? "", direccion: f.entrega.direccion, usar: true } : null);
    setCobro({
      total: f.total != null ? String(f.total) : "",
      moneda: f.moneda ?? "MXN",
      pago: f.pago ?? "contado",
      dias: f.diasCredito != null ? String(f.diasCredito) : f.pago === "credito" ? "30" : "",
      tc: f.tipoCambio ? String(f.tipoCambio) : "",
      sub: f.subtotal != null ? String(f.subtotal) : "",
      subLeido: f.subtotal != null,
    });
    const leidoTexto = (x: string | null | undefined) => !!(x && x.trim());
    setFijo({
      folio: leidoTexto(f.folio), fecha: leidoTexto(f.fecha),
      nombre: leidoTexto(c.nombre), razon: leidoTexto(c.razon), rfc: leidoTexto(c.rfc), direccion: leidoTexto(c.direccion), telefono: leidoTexto(c.telefono),
      total: f.total != null, moneda: !!f.moneda, pago: !!f.pago, dias: f.diasCredito != null,
      lineas: ls.length > 0, clave: ls.map((l) => !!l.clave || !!l.descripcion), cant: ls.map((l) => l.cantidad !== ""),
    });
    setConfirmado(false);
    setLeida(true);
    onLeida?.((f.folio ?? "").trim().toUpperCase());
    if (f.folio) void revisarFolio(f.folio);
    void buscarCliente(c);
    setCatalogo(await verificarClavesAction(ls.map((l) => l.clave)));
  }

  async function elegir(tipo: "pdf" | "xml", f: File | null) {
    if (tipo === "pdf") setPdf(f);
    else setXml(f);
    if (!f) return;
    setNotice(null);
    setLeyendo(true);
    try {
      const nuevo = { ...leidos.current, [tipo]: tipo === "xml" ? leerFacturaXml(await f.text()) : await leerPdf(f) };
      leidos.current = nuevo;
      const junto = combinar(nuevo.xml, nuevo.pdf);
      if (junto) await aplicar(junto, nuevo.xml ? "XML" : "PDF");
    } catch {
      setNotice({ tone: "error", text: "No pude leer ese archivo. Revisa que sea el PDF de la factura y vuelve a subirlo." });
    } finally {
      setLeyendo(false);
    }
  }

  function reiniciar() {
    leidos.current = { pdf: null, xml: null };
    setPdf(null);
    setXml(null);
    if (pdfRef.current) pdfRef.current.value = "";
    if (xmlRef.current) xmlRef.current.value = "";
    setLeida(false);
    setAvisos([]);
    setV({ folio: "", fecha: "", cliente: "", vendedor: "", notas: "", uuid: "", comentarios: "", pedido: "" });
    setLineas([]);
    setDup(null);
    setCli({ nombre: "", razon: "", rfc: "", direccion: "", telefono: "" });
    setEntrega(null);
    setMatch(null);
    setElegido(cliente);
    setCobro({ total: "", moneda: "MXN", pago: "contado", dias: "", tc: "", sub: "" });
    setFijo(SIN_FIJO);
    setConfirmado(false);
    setNotice(null);
    onLeida?.("");
  }

  const setL = (i: number, k: keyof Linea, val: string) => setLineas((x) => x.map((l, j) => (j === i ? { ...l, [k]: k === "clave" ? val.toUpperCase() : val } : l)));
  const setC = (k: keyof Cliente) => (e: React.ChangeEvent<HTMLInputElement>) => setCli((s) => ({ ...s, [k]: k === "rfc" ? e.target.value.toUpperCase() : e.target.value }));
  // Almacen desconectado (Configuracion): la venta no se manda a cargar, nada se escanea.
  const escaneables = almacen ? lineas.filter((l) => l.clave && catalogo[l.clave.toUpperCase()]) : [];
  const clienteFinal = elegido ?? match;
  // Ligada a una anterior ya pagada: la comision de cada articulo es obligatoria (cuenta en este pago).
  const comisionOk = !ant || sencillo || lineas.every((l) => (l.comision ?? "").trim() !== "" && Number(l.comision) >= 0 && Number(l.comision) <= 100);
  const lineasOk = lineas.length > 0 && lineas.every((l) => Number(l.cantidad) > 0) && comisionOk;
  const ventaOk = !venta || ((!!clienteFinal || !!(cli.nombre.trim() || cli.razon.trim())) && Number(cobro.total) > 0);
  // Que le falta para poder guardar (el boton se queda gris; aqui se dice por que).
  const faltaGuardar = [
    !v.folio.trim() && "el folio de la factura",
    !!dup && "esta factura ya está subida (ver el aviso de arriba)",
    lineas.length === 0 && "al menos un artículo",
    lineas.length > 0 && !lineas.every((l) => Number(l.cantidad) > 0) && "la cantidad de todos los artículos",
    !comisionOk && "el % de comisión de todos los artículos (es una factura anterior ya pagada)",
    venta && !(clienteFinal || cli.nombre.trim() || cli.razon.trim()) && "el cliente",
    venta && !(Number(cobro.total) > 0) && "el total de la factura",
    !confirmado && "marcar la casilla de que revisaste la factura",
  ].filter(Boolean) as string[];
  const datosLineas = () =>
    lineas.map((l) => ({
      clave: l.clave || null, descripcion: l.descripcion, unidad: l.unidad || null, cantidad: Number(l.cantidad),
      ...(venta ? { importe: l.importe ?? null, comision_pct: l.comision && l.comision.trim() !== "" ? Number(l.comision) : null, envio: l.envio && Number(l.envio) > 0 ? Number(l.envio) : null } : {}),
    }));

  function guardar() {
    run("s", () => {
      const fd = new FormData();
      if (pdf) fd.set("pdf", pdf);
      if (xml) fd.set("xml", xml);
      if (!venta) {
        fd.set("datos", JSON.stringify({ folio: v.folio, fecha: v.fecha, cliente: v.cliente, vendedor: v.vendedor, notas: v.notas, lineas: datosLineas() }));
        return crearSalidaAction(fd);
      }
      fd.set("datos", JSON.stringify({
        folio: v.folio, fecha: v.fecha || null, uuid: v.uuid || null, vendedor_factura: v.vendedor || null, notas_almacen: almacen ? v.notas || null : null,
        // Los descuentos de la factura quedan anotados en la venta.
        comentarios: [v.comentarios, lineas.filter((l) => l.descuentoPct).map((l) => `Descuento ${l.descuentoPct}% en ${l.clave || l.descripcion.slice(0, 40)}`).join("; ")].filter(Boolean).join(" · ").slice(0, 2000) || null,
        pedido: v.pedido || null,
        customer_id: elegido?.id ?? null, nombre: cli.nombre, razon_social: cli.razon, rfc: cli.rfc, direccion: cli.direccion, telefono: cli.telefono,
        entrega_nombre: entrega?.usar ? entrega.nombre || null : null, entrega_direccion: entrega?.usar ? entrega.direccion || null : null,
        total: Number(cobro.total), subtotal: Number(cobro.sub) > 0 ? Number(cobro.sub) : null, moneda: cobro.moneda, tipo_cambio: cobro.moneda === "USD" && Number(cobro.tc) > 0 ? Number(cobro.tc) : null, pago: cobro.pago, dias_credito: cobro.pago === "credito" ? Number(cobro.dias) || 30 : null,
        lineas: datosLineas(),
      }));
      if (por) fd.set("por", por.id);
      return ventaDesdeFacturaAction(fd);
    }, (r) => {
      if (!r.ok) return;
      if (venta && onGuardada) return onGuardada((r as { id: string }).id, v.folio);
      if (venta && volverA) return router.push(volverA);
      if (venta && por) return router.push(`/ventas/vendedor/${por.id}?nueva=factura`);
      router.push(venta ? `/vendedor/bitacora/venta/${(r as { id: string }).id}?nueva=factura` : `/entregas/${(r as { id: string }).id}?nueva=1`);
    });
  }

  return (
    <div className="space-y-4">
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      <Card
        className={`space-y-3 p-4 sm:p-5 transition ${arrastrando ? "ring-4 ring-brand-300 bg-brand-50" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setArrastrando(true); }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setArrastrando(false); }}
        onDrop={(e) => { e.preventDefault(); void soltar(e.dataTransfer.files); }}
      >
        {sencillo ? (
          <>
            <label
              className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-4 px-4 py-8 text-center transition ${leida ? "border-green-500 bg-green-50" : "border-red-500 bg-red-50 hover:bg-red-100"}`}
            >
              <span className={`text-5xl ${leida ? "text-green-600" : "text-red-600"}`} aria-hidden>{leida ? "✓" : "⬆"}</span>
              <span className={`text-2xl font-black uppercase tracking-wide sm:text-3xl ${leida ? "text-green-700" : "text-red-700"}`}>{leida ? "PDF de la factura listo" : "Sube tu PDF de la factura"}</span>
              <span className={`text-base ${leida ? "text-green-800" : "text-red-800"}`}>{leida ? pdf?.name : leyendo ? "Leyendo..." : "Toca aquí para elegirlo (o arrástralo a este cuadro)"}</span>
              <input ref={pdfRef} type="file" accept="application/pdf" className="hidden" onChange={(e) => void elegir("pdf", e.target.files?.[0] ?? null)} />
            </label>
            {leyendo && <p className="flex items-center justify-center gap-2 text-base text-slate-700"><Spinner className="h-5 w-5" /> Leyendo la factura...</p>}
            {leida && <p className="text-center text-sm"><button type="button" className="font-semibold text-red-700 underline" onClick={reiniciar}>¿Es otro PDF? Quitarlo y subir otro</button></p>}
          </>
        ) : (<>
        <p className="font-semibold text-slate-900">1. Sube la factura</p>
        <p className="text-sm text-slate-600">{arrastrando ? "Suelta aquí el PDF (y el XML si lo tienes)" : "Arrastra aquí el PDF de la factura (desde el correo o la carpeta) o elígelo con el botón."}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex cursor-pointer items-center gap-2 rounded-md border border-dashed border-slate-400 bg-white px-3 py-4 text-sm hover:bg-slate-50">
            <span className="font-medium text-slate-800">PDF de la factura</span>
            <span className="truncate text-slate-500">{pdf?.name ?? "Elegir archivo"}</span>
            <input ref={pdfRef} type="file" accept="application/pdf" className="hidden" onChange={(e) => void elegir("pdf", e.target.files?.[0] ?? null)} />
          </label>
          <label className="flex cursor-pointer items-center gap-2 rounded-md border border-dashed border-slate-400 bg-white px-3 py-4 text-sm hover:bg-slate-50">
            <span className="font-medium text-slate-800">XML (opcional, más exacto)</span>
            <span className="truncate text-slate-500">{xml?.name ?? "Elegir archivo"}</span>
            <input ref={xmlRef} type="file" accept=".xml,text/xml,application/xml" className="hidden" onChange={(e) => void elegir("xml", e.target.files?.[0] ?? null)} />
          </label>
        </div>
        {leyendo && <p className="flex items-center gap-2 text-sm text-slate-600"><Spinner className="h-4 w-4" /> Leyendo la factura...</p>}
        {leida && (
          <p className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
            Lo que viene en la factura no se puede cambiar.
            <button type="button" className="font-medium text-red-700 underline" onClick={reiniciar}>¿Se leyó mal? Quitar y subir otra vez</button>
          </p>
        )}
        </>)}
      </Card>

      {leida && (
        <>
          <Card className="space-y-3 p-4 sm:p-5">
            <p className="font-semibold text-slate-900">2. Revisa lo que se leyó</p>
            <p className="text-xs text-slate-500">Lo gris viene de la factura y no se edita. Lo amarillo no se pudo leer: escríbelo.</p>
            {avisos.map((a) => <Alert key={a} tone="error">{a}</Alert>)}
            {dup && (
              <Alert tone="error">
                <span className="font-semibold">Folio repetido.</span> {dup.mensaje}
                {dup.usado.puede_ver && dup.usado.id && <> <a href={`/entregas/${dup.usado.id}`} className="underline">Ver la entrega</a>.</>}
                {" "}Si fue un error y hay que volver a subirla, primero se cancela la anterior.
              </Alert>
            )}
            {ant && !dup && (
              <Alert tone="info">
                <span className="font-semibold">Esta factura ya está en tu bitácora como factura de antes de noviembre</span> ({ant.folio}, {ant.moneda} ${Number(ant.monto).toLocaleString("es-MX", { minimumFractionDigits: 2 })}{ant.pagada && ant.fecha_cobro ? `, pagada el ${new Date(`${ant.fecha_cobro}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" })}` : ""}).
                {" "}Al guardar, este PDF se liga a esa misma factura (no se duplica ni va a almacén).{!sencillo && " Pon el % de comisión de cada artículo para que cuente en tus comisiones."}
              </Alert>
            )}
            <div className={`grid gap-3 ${venta ? "sm:grid-cols-2" : "sm:grid-cols-[10rem_10rem_1fr]"}`}>
              <Field label="Folio *"><Input value={v.folio} readOnly={fijo.folio} onChange={(e) => { setV((s) => ({ ...s, folio: e.target.value.toUpperCase() })); setDup(null); setAnt(null); }} onBlur={(e) => !fijo.folio && revisarFolio(e.target.value)} className={`font-mono ${dup ? "border-red-400 bg-red-50" : fijo.folio ? FIJO_CLS : FALTA_CLS}`} /></Field>
              <Field label="Fecha de la factura"><Input type="date" value={v.fecha} max={today} readOnly={fijo.fecha} onChange={(e) => setV((s) => ({ ...s, fecha: e.target.value }))} className={fijo.fecha ? FIJO_CLS : FALTA_CLS} /></Field>
              {!venta && <Field label="Cliente"><Input value={v.cliente} readOnly={!!v.cliente && fijo.folio} onChange={(e) => setV((s) => ({ ...s, cliente: e.target.value }))} className={v.cliente && fijo.folio ? FIJO_CLS : ""} /></Field>}
            </div>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium text-slate-700">Artículos</p>
                {venta && !sencillo && lineas.length > 1 && (
                  <label className="flex items-center gap-1.5 text-xs text-slate-600">
                    Mismo % de comisión para todos
                    <input
                      inputMode="decimal"
                      placeholder="%"
                      className="w-14 rounded border border-slate-300 px-2 py-1 text-right text-sm"
                      onChange={(e) => { const p = e.target.value.replace(/[^\d.]/g, ""); setLineas((x) => x.map((y) => ({ ...y, comision: p }))); }}
                    />
                  </label>
                )}
              </div>
              {venta && !sencillo && ant && !comisionOk && <p className="text-sm font-semibold text-red-700">Falta el % de comisión en algún artículo: es obligatorio porque esta factura ya está pagada.</p>}
              {venta && !sencillo && <p className="text-xs text-slate-500">El % de comisión de cada artículo lo puedes poner ahora o después, pero es obligatorio para marcar la venta como pagada. Si el envío viene como renglón aparte (servicios diversos), ponle 0%.</p>}
              {venta && !sencillo && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                  ¿El envío viene incluido en los artículos?
                  {(["no", "total", "articulo"] as const).map((m) => (
                    <button key={m} type="button" onClick={() => { setEnvioModo(m); if (m === "no") setLineas((x) => x.map((y) => ({ ...y, envio: "" }))); if (m === "total") repartir(envioTotal); }}
                      className={`rounded-full border px-2.5 py-0.5 ${envioModo === m ? "border-brand-600 bg-brand-600 text-white" : "border-slate-300 bg-white text-slate-700"}`}>
                      {m === "no" ? "No" : m === "total" ? "Sí, en el total" : "Sí, por artículo"}
                    </button>
                  ))}
                  {envioModo === "total" && (
                    <span className="flex items-center gap-1">
                      Envío total $
                      <input value={envioTotal} onChange={(e) => repartir(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder="0.00" className="w-24 rounded border border-slate-300 px-2 py-1 text-right text-sm" />
                      <span className="text-slate-500">(se reparte entre los artículos según su importe)</span>
                    </span>
                  )}
                </div>
              )}
              <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
                {lineas.map((l, i) => {
                  const enCat = l.clave && catalogo[l.clave.toUpperCase()];
                  return (
                    <li key={i} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center">
                      <input value={l.clave} readOnly={!!fijo.clave[i]} onChange={(e) => setL(i, "clave", e.target.value)} onBlur={async () => !fijo.clave[i] && setCatalogo({ ...catalogo, ...(await verificarClavesAction([l.clave])) })} placeholder={fijo.clave[i] ? "Sin clave" : "ESC-..."} className={`w-full rounded border border-slate-300 px-2 py-1.5 font-mono text-sm sm:w-44 ${fijo.clave[i] ? FIJO_CLS : FALTA_CLS}`} />
                      <div className="min-w-0 flex-1 text-sm">
                        {venta && !l.descripcion && !enCat ? (
                          <input value={l.descripcion} onChange={(e) => setL(i, "descripcion", e.target.value)} placeholder="Descripción" className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm" />
                        ) : (
                          <p className="text-slate-800">{enCat || l.descripcion || "Sin descripción"}</p>
                        )}
                        {(l.precio != null || l.importe != null) && (
                          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                            {l.precio != null && <span>Precio ${mx(l.precio)}</span>}
                            {!!l.descuentoPct && <span className="rounded bg-rose-100 px-1.5 py-0.5 font-semibold text-rose-800">Descuento {l.descuentoPct}%</span>}
                            {l.importe != null && <span className="font-medium text-slate-800">Importe ${mx(l.importe)}</span>}
                          </p>
                        )}
                        {almacen && <p className={`text-xs ${enCat ? "text-green-700" : "text-amber-700"}`}>{enCat ? "En el catálogo: se escanea al cargar" : l.clave ? "Esa clave no está en el catálogo: no se escanea" : "Sin clave ESC (servicio o flete): no se escanea"}</p>}
                      </div>
                      <input value={l.cantidad} readOnly={!!fijo.cant[i]} onChange={(e) => setL(i, "cantidad", e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder="Cant." className={`w-20 rounded border border-slate-300 px-2 py-1.5 text-right text-sm ${fijo.cant[i] ? FIJO_CLS : FALTA_CLS}`} aria-label="Cantidad" />
                      <span className="w-24 truncate text-xs text-slate-500">{l.unidad}</span>
                      {venta && envioModo === "articulo" && (
                        <label className="flex items-center gap-1 text-xs text-slate-600" title="Envío incluido en este artículo (se resta del importe para la comisión)">
                          − envío
                          <input
                            value={l.envio ?? ""}
                            onChange={(e) => setLineas((x) => x.map((y, j) => (j === i ? { ...y, envio: e.target.value.replace(/[^\d.]/g, "") } : y)))}
                            inputMode="decimal"
                            placeholder="0"
                            className="w-16 rounded border border-slate-300 px-2 py-1.5 text-right text-sm"
                            aria-label="Envío incluido"
                          />
                        </label>
                      )}
                      {venta && envioModo === "total" && Number(l.envio || 0) > 0 && <span className="text-xs text-slate-500">− envío ${mx(Number(l.envio))}</span>}
                      {venta && !sencillo && (
                        <label className="flex items-center gap-1 text-xs text-slate-600" title="% de comisión de este artículo (obligatorio al marcar la venta pagada)">
                          % com.
                          <input
                            value={l.comision ?? ""}
                            onChange={(e) => setLineas((x) => x.map((y, j) => (j === i ? { ...y, comision: e.target.value.replace(/[^\d.]/g, "") } : y)))}
                            inputMode="decimal"
                            placeholder="0"
                            className="w-14 rounded border border-slate-300 px-2 py-1.5 text-right text-sm"
                            aria-label="Porcentaje de comisión"
                          />
                          {l.comision && l.importe != null ? <span className="w-20 tabular-nums text-slate-700">= ${mx(Math.round(Math.max(l.importe - Number(l.envio || 0), 0) * Number(l.comision)) / 100)}</span> : null}
                        </label>
                      )}
                      {!fijo.lineas && <button type="button" onClick={() => setLineas((x) => x.filter((_, j) => j !== i))} className="text-xs text-red-700">Quitar</button>}
                    </li>
                  );
                })}
              </ul>
              {!fijo.lineas && <button type="button" className="text-xs text-brand-700 underline" onClick={() => setLineas((x) => [...x, { clave: "", descripcion: "", unidad: "", cantidad: "" }])}>+ Agregar renglón</button>}
            </div>
            {(!venta || escaneables.length > 0) && (
              <Field label="Notas para almacén (opcional)"><Input value={v.notas} onChange={(e) => setV((s) => ({ ...s, notas: e.target.value }))} placeholder="Ej. Sale hoy en la tarde por Estafeta" /></Field>
            )}
          </Card>

          {venta && (
            <>
              <Card className="space-y-3 p-4 sm:p-5">
                <p className="font-semibold text-slate-900">3. Cliente</p>
                {elegido ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm">
                    <span className="font-medium text-slate-900">{elegido.nombre}</span>
                    <span className="text-green-800">elegido a mano. Se le completan los datos que le falten.</span>
                    <button type="button" className="ml-auto text-xs text-brand-700 underline" onClick={() => setElegido(null)}>Usar el de la factura</button>
                  </div>
                ) : match ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm">
                    <span className="font-medium text-slate-900">{match.nombre}{match.sucursal ? ` (sucursal de ${match.sucursal})` : ""}</span>
                    <span className="text-green-800">ya está registrado{match.rfc && match.rfc === cli.rfc ? " (mismo RFC)" : ""}. Se le completan los datos que le falten.</span>
                    <button type="button" className="ml-auto text-xs text-brand-700 underline" onClick={() => setCambiar(true)}>No es este</button>
                  </div>
                ) : (
                  <p className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">Cliente nuevo: se da de alta con estos datos. <button type="button" className="text-xs underline" onClick={() => setCambiar(true)}>Ya existe, elegirlo</button></p>
                )}
                {cambiar && !elegido && (
                  <div className="space-y-1">
                    <CustomerLookup placeholder="Busca al cliente (nombre, RFC o contacto)" onPick={(c) => { setElegido({ id: c.id, nombre: c.nombre }); setCambiar(false); }} />
                    <button type="button" className="text-xs text-slate-500 underline" onClick={() => setCambiar(false)}>Cerrar</button>
                  </div>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Nombre comercial"><Input value={cli.nombre} readOnly={fijo.nombre} onChange={setC("nombre")} onBlur={() => !elegido && buscarCliente(cli)} className={`${fijo.nombre ? FIJO_CLS : ""}`} /></Field>
                  <Field label="Razón social"><Input value={cli.razon} readOnly={fijo.razon} onChange={setC("razon")} onBlur={() => !elegido && buscarCliente(cli)} className={`${fijo.razon ? FIJO_CLS : ""}`} /></Field>
                  <Field label="RFC"><Input value={cli.rfc} readOnly={fijo.rfc} onChange={setC("rfc")} onBlur={() => !elegido && buscarCliente(cli)} className={`font-mono ${fijo.rfc ? FIJO_CLS : ""}`} /></Field>
                  <Field label="Teléfono"><Input value={cli.telefono} readOnly={fijo.telefono} onChange={setC("telefono")} className={`${fijo.telefono ? FIJO_CLS : ""}`} /></Field>
                </div>
                <Field label="Dirección fiscal"><Input value={cli.direccion} readOnly={fijo.direccion} onChange={setC("direccion")} className={fijo.direccion ? FIJO_CLS : ""} /></Field>
                {entrega && (
                  <div className="space-y-2 rounded-lg border border-violet-200 bg-violet-50/60 p-3">
                    <label className="flex items-start gap-2 text-sm">
                      <input type="checkbox" className="mt-0.5" checked={entrega.usar} onChange={(e) => setEntrega({ ...entrega, usar: e.target.checked })} />
                      <span>
                        <span className="font-semibold text-violet-900">La factura trae otro domicilio de entrega</span>
                        <span className="block text-violet-900/80">
                          Se registra como sucursal: <b>{(elegido?.nombre ?? match?.nombre ?? (cli.nombre || cli.razon)) || "el cliente"} · {entrega.nombre || "Entrega"}</b>, y la venta queda en esa sucursal. Si ya existe, se usa la misma.
                        </span>
                      </span>
                    </label>
                    {entrega.usar && (
                      <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
                        <Field label="Nombre de la sucursal"><Input value={entrega.nombre} onChange={(e) => setEntrega({ ...entrega, nombre: e.target.value })} maxLength={80} placeholder="Ej. Planta Zootecnia" /></Field>
                        <Field label="Domicilio de entrega"><Input value={entrega.direccion} onChange={(e) => setEntrega({ ...entrega, direccion: e.target.value })} maxLength={300} /></Field>
                      </div>
                    )}
                  </div>
                )}
              </Card>

              <Card className="space-y-3 p-4 sm:p-5">
                <p className="font-semibold text-slate-900">4. Cobranza</p>
                <div className="grid gap-3 sm:grid-cols-4">
                  <Field label="Total de la factura *"><Input value={cobro.total} readOnly={fijo.total} onChange={(e) => setCobro((s) => ({ ...s, total: e.target.value.replace(/[^\d.]/g, "") }))} inputMode="decimal" className={fijo.total ? FIJO_CLS : FALTA_CLS} /></Field>
                  <Field label="Subtotal sin IVA"><Input value={cobro.sub} readOnly={!!cobro.subLeido} onChange={(e) => setCobro((s) => ({ ...s, sub: e.target.value.replace(/[^\d.]/g, "") }))} inputMode="decimal" placeholder="Si lo dejas vacío se calcula" className={cobro.subLeido ? FIJO_CLS : ""} /></Field>
                  <Field label="Moneda">
                    <Select value={cobro.moneda} disabled={fijo.moneda} className={fijo.moneda ? FIJO_CLS : ""} onChange={(e) => setCobro((s) => ({ ...s, moneda: e.target.value as Cobro["moneda"] }))}><option value="MXN">MXN</option><option value="USD">USD</option></Select>
                  </Field>
                  <Field label="Pago">
                    <Select value={cobro.pago} disabled={fijo.pago} className={fijo.pago ? FIJO_CLS : FALTA_CLS} onChange={(e) => setCobro((s) => ({ ...s, pago: e.target.value as Cobro["pago"], dias: e.target.value === "credito" ? s.dias || "30" : "" }))}><option value="contado">Contado</option><option value="credito">Crédito</option></Select>
                  </Field>
                  {cobro.moneda === "USD" && (
                    <Field label="Tipo de cambio">
                      <Input value={cobro.tc} onChange={(e) => setCobro((s) => ({ ...s, tc: e.target.value.replace(/[^\d.]/g, "") }))} inputMode="decimal" placeholder="Si la factura no lo trae, déjalo vacío" className={cobro.tc ? FIJO_CLS : ""} />
                    </Field>
                  )}
                  {cobro.pago === "credito" && <Field label="Días de crédito"><Input value={cobro.dias} readOnly={fijo.dias} onChange={(e) => setCobro((s) => ({ ...s, dias: e.target.value.replace(/\D/g, "") }))} inputMode="numeric" className={fijo.dias ? FIJO_CLS : FALTA_CLS} /></Field>}
                </div>
                <p className="text-xs text-slate-500">
                  {cobro.pago === "credito" && v.fecha && Number(cobro.dias) > 0 ? `Vence el ${sumarDias(v.fecha, Number(cobro.dias))}. ` : ""}
                  Cuando te paguen, márcala como Cobrada en tus ventas.
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Pedido / OC del cliente (opcional)">
                    <Input value={v.pedido} onChange={(e) => setV((s) => ({ ...s, pedido: e.target.value }))} />
                    <PoPegatron po={v.pedido} />
                  </Field>
                  <Field label="Comentarios (opcional)"><Input value={v.comentarios} onChange={(e) => setV((s) => ({ ...s, comentarios: e.target.value }))} /></Field>
                </div>
              </Card>
            </>
          )}

          <label className={sencillo ? `flex items-center gap-3 rounded-xl border-2 px-4 py-4 text-lg font-semibold ${confirmado ? "border-green-500 bg-green-50 text-green-900" : "border-amber-400 bg-amber-50 text-slate-900"}` : "flex items-start gap-2 rounded-md border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800"}>
            <input type="checkbox" checked={confirmado} onChange={(e) => setConfirmado(e.target.checked)} className={sencillo ? "h-7 w-7 shrink-0" : "mt-0.5 h-4 w-4"} />
            <span>Revisé que el folio, {venta ? "el cliente, el total, " : ""}los artículos y las cantidades coinciden con la factura.</span>
          </label>
          {faltaGuardar.length > 0 && busy !== "s" && (
            <p className={`rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900 ${sencillo ? "text-base font-semibold" : "text-sm"}`}>
              Para poder guardar falta: {faltaGuardar.join(" · ")}.
            </p>
          )}
          {sencillo ? (
            <button
              type="button"
              disabled={busy === "s" || !confirmado || !v.folio.trim() || !!dup || !lineasOk || !ventaOk}
              onClick={guardar}
              className={`flex w-full items-center justify-center gap-3 rounded-2xl px-6 py-6 text-2xl font-black uppercase text-white shadow-lg transition sm:text-3xl ${busy === "s" ? "bg-green-700" : confirmado && v.folio.trim() && !dup && lineasOk && ventaOk ? "animate-pulse bg-green-600 ring-4 ring-green-300 hover:bg-green-700" : "cursor-not-allowed bg-slate-300"}`}
            >
              {busy === "s" ? <><Spinner className="h-7 w-7" /> Guardando...</> : `✓ ${textoGuardar ?? "Guardar"}`}
            </button>
          ) : (
          <div className="flex flex-wrap items-center gap-3">
            <Button loading={busy === "s"} disabled={!confirmado || !v.folio.trim() || !!dup || !lineasOk || !ventaOk} onClick={guardar}>
              {venta ? (escaneables.length ? "Registrar venta y mandar a almacén" : "Registrar venta") : "Mandar a almacén para cargar"}
            </Button>
            {almacen && <span className="text-sm text-slate-500">{escaneables.length} de {lineas.length} partida(s) se escanean en almacén</span>}
            <Button variant="ghost" className="!text-red-700" onClick={reiniciar}>Cancelar y subir otra</Button>
          </div>
          )}
        </>
      )}
    </div>
  );
}

/** Si la orden de compra es una P/O de Pegatron que subio la jefa, lo avisa. */
function PoPegatron({ po }: { po: string }) {
  const [hit, setHit] = useState<{ folio: string; po_numero: string } | null>(null);
  useEffect(() => {
    const t = po.trim();
    if (t.length < 4) return setHit(null);
    let vivo = true;
    const id = window.setTimeout(() => {
      buscarPoPegatronAction(t).then((r) => vivo && setHit(r));
    }, 300);
    return () => { vivo = false; window.clearTimeout(id); };
  }, [po]);
  if (!hit) return null;
  return <p className="mt-1 text-xs font-medium text-green-700">✓ Pedido Pegatron P/O {hit.po_numero} ({hit.folio}): al guardar, compras verá que ya se facturó.</p>;
}
