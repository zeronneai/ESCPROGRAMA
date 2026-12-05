"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { cerrarCicloAction, guardarCiclicoAction } from "@/actions/ciclico";
import { Card } from "@/components/ui";

export type Clase = "A" | "B" | "C";
export interface ArticuloAbc { clave: string; nombre: string; um: string | null; clase: Clase; rango: number | null; grupo: string; existencia: number | null }
export interface Ciclo { id: string; clase: Clase; iniciado_at: string; limite_at: string; cerrado_at: string | null }
export interface Conteo { id: number; ciclo_id: string; clave: string; columnas: number[]; total: number; nota: string | null; guardado_id: string; guardado_at?: string | null }
export interface Guardado { id: string; guardado_at: string; guardado_nombre: string | null; renglones: number }

const DIA = 86400000;
const ZONA = "America/Chihuahua";
const fecha = (s: string, hora = false) =>
  new Date(s).toLocaleString("es-MX", { timeZone: ZONA, day: "numeric", month: "short", ...(hora ? { hour: "2-digit", minute: "2-digit" } : { year: "numeric" }) });
const num = (n: number) => n.toLocaleString("es-MX", { maximumFractionDigits: 3 });
const sinAcentos = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const COLOR: Record<Clase, { chip: string; borde: string; barra: string }> = {
  A: { chip: "bg-rose-100 text-rose-800", borde: "border-rose-200", barra: "bg-rose-500" },
  B: { chip: "bg-amber-100 text-amber-800", borde: "border-amber-200", barra: "bg-amber-500" },
  C: { chip: "bg-sky-100 text-sky-800", borde: "border-sky-200", barra: "bg-sky-500" },
};
const aTexto = (c: number[]) => c.map((x) => String(x));
const suma = (c: string[]) => c.reduce((a, x) => a + (x.trim() === "" || isNaN(Number(x)) ? 0 : Number(x)), 0);
const iguales = (a: string[], b: string[]) => {
  const x = a.filter((s) => s.trim() !== "").map(Number), y = b.filter((s) => s.trim() !== "").map(Number);
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

/**
 * Inventario ciclico: lista de la clasificacion ABC juntada por grupo (como estan fisicamente), con varias
 * columnas por articulo que se suman. "Guardar" manda todo lo cambiado con la misma fecha y hora.
 */
export function InventarioCiclico({ articulos, clases, ciclos, conteos, guardados, captura, verSistema, prueba = false }: {
  articulos: ArticuloAbc[];
  clases: { clase: Clase; plazo_dias: number; frecuencia: string }[];
  ciclos: Ciclo[];
  conteos: Conteo[];
  guardados: Guardado[];
  captura: boolean;
  verSistema: boolean;
  /** Vista de prueba (comprador): se ve como almacén pero no se guarda. */
  prueba?: boolean;
}) {
  const [ahora] = useState(() => Date.now());
  const abierto = useMemo(() => {
    const m: Partial<Record<Clase, Ciclo>> = {};
    for (const c of ciclos) if (!c.cerrado_at && !m[c.clase]) m[c.clase] = c;
    return m;
  }, [ciclos]);
  const ultimoCerrado = useMemo(() => {
    const m: Partial<Record<Clase, Ciclo>> = {};
    for (const c of ciclos) if (c.cerrado_at && !m[c.clase]) m[c.clase] = c;
    return m;
  }, [ciclos]);
  // Ultimo conteo de cada articulo en el ciclo abierto de su clase.
  const actual = useMemo(() => {
    const ids = new Set(Object.values(abierto).map((c) => c!.id));
    const m = new Map<string, Conteo>();
    for (const c of conteos) if (ids.has(c.ciclo_id) && !m.has(c.clave)) m.set(c.clave, c);
    return m;
  }, [conteos, abierto]);

  const maxGuardado = Math.max(1, ...[...actual.values()].map((c) => c.columnas.length));
  const [ncols, setNcols] = useState(Math.max(3, maxGuardado));
  const [edits, setEdits] = useState<Record<string, string[]>>({});
  const [q, setQ] = useState("");
  const [clase, setClase] = useState<Clase | "todas">("todas");
  const [soloExist, setSoloExist] = useState(true);
  const [soloPend, setSoloPend] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [cerrando, setCerrando] = useState<Clase | null>(null);
  const [verHist, setVerHist] = useState(false);
  const [pend, start] = useTransition();

  const base = (clave: string) => aTexto(actual.get(clave)?.columnas ?? []);
  const valores = (clave: string) => {
    const v = edits[clave] ?? base(clave);
    return v.length >= ncols ? v : [...v, ...Array(ncols - v.length).fill("")];
  };
  const sucios = Object.keys(edits).filter((k) => !iguales(edits[k], base(k)));
  const sucio = new Set(sucios);

  useEffect(() => {
    if (!sucio.size) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [sucio.size]);

  const porClase = useMemo(() => {
    const m: Record<Clase, { total: number; contados: number; conExist: number }> = { A: { total: 0, contados: 0, conExist: 0 }, B: { total: 0, contados: 0, conExist: 0 }, C: { total: 0, contados: 0, conExist: 0 } };
    for (const a of articulos) {
      const x = m[a.clase];
      x.total++;
      if ((a.existencia ?? 0) > 0 || a.existencia == null) x.conExist++;
      if (actual.has(a.clave)) x.contados++;
    }
    return m;
  }, [articulos, actual]);

  const palabras = sinAcentos(q).trim().split(/\s+/).filter(Boolean);
  const lista = articulos.filter(
    (a) =>
      (clase === "todas" || a.clase === clase) &&
      (!soloExist || a.existencia == null || a.existencia > 0 || actual.has(a.clave) || edits[a.clave]) &&
      (!soloPend || !actual.has(a.clave)) &&
      (!palabras.length || palabras.every((w) => sinAcentos(`${a.clave} ${a.nombre} ${a.grupo}`).includes(w))),
  );
  const grupos = useMemo(() => {
    const m = new Map<string, ArticuloAbc[]>();
    for (const a of lista) m.set(a.grupo, [...(m.get(a.grupo) ?? []), a]);
    return [...m.entries()];
  }, [lista]);

  const cambiar = (clave: string, i: number, v: string) => {
    setMsg(null);
    setEdits((e) => {
      const arr = [...(e[clave] ?? base(clave))];
      while (arr.length <= i) arr.push("");
      arr[i] = v.replace(",", ".");
      return { ...e, [clave]: arr };
    });
  };

  const guardar = () => {
    if (prueba) return setMsg({ ok: false, t: "Es la vista de prueba: así lo ve almacén, pero aquí no se guarda." });
    const renglones = sucios.map((clave) => ({
      clave,
      columnas: (edits[clave] ?? base(clave)).filter((s) => s.trim() !== "").map(Number),
      nota: actual.get(clave)?.nota ?? undefined,
    }));
    if (renglones.some((r) => r.columnas.some((n) => isNaN(n) || n < 0))) return setMsg({ ok: false, t: "Hay un número que no es válido o es negativo." });
    const vacios = renglones.filter((r) => !r.columnas.length);
    if (vacios.length === renglones.length) return setMsg({ ok: false, t: "No hay ningún conteo que guardar." });
    start(async () => {
      const r = await guardarCiclicoAction(renglones.filter((x) => x.columnas.length));
      if (!r.ok) return setMsg({ ok: false, t: r.error });
      setEdits({});
      setMsg({ ok: true, t: `Se guardaron ${r.renglones} artículo(s) el ${fecha(r.at, true)}.` });
    });
  };

  const cerrar = (k: Clase) => {
    if (prueba) { setCerrando(null); return setMsg({ ok: false, t: "Es la vista de prueba: aquí no se cierra el ciclo." }); }
    const c = abierto[k];
    if (!c) return;
    start(async () => {
      const r = await cerrarCicloAction(c.id);
      setCerrando(null);
      setMsg(r.ok ? { ok: true, t: `Se terminó el conteo de la clase ${k}. El siguiente número que guardes de esa clase empieza un ciclo nuevo.` } : { ok: false, t: r.error });
    });
  };

  const descargar = (c: Ciclo) => {
    const ult = new Map<string, Conteo>();
    for (const x of conteos) if (x.ciclo_id === c.id && !ult.has(x.clave)) ult.set(x.clave, x);
    const arts = articulos.filter((a) => a.clase === c.clase);
    const n = Math.max(1, ...[...ult.values()].map((x) => x.columnas.length));
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const cab = ["Clave", "Artículo", "U. med.", "Clase", "Grupo", ...Array.from({ length: n }, (_, i) => `Conteo ${i + 1}`), "Total contado", ...(verSistema ? ["Existencia sistema (30/11/2026)", "Diferencia"] : []), "Guardado", "Nota"];
    const filas = arts.map((a) => {
      const x = ult.get(a.clave);
      return [a.clave, a.nombre, a.um, a.clase, a.grupo, ...Array.from({ length: n }, (_, i) => x?.columnas[i] ?? ""), x ? x.total : "",
        ...(verSistema ? [a.existencia ?? "", x && a.existencia != null ? x.total - a.existencia : ""] : []),
        x?.guardado_at ? fecha(x.guardado_at, true) : "", x?.nota ?? ""];
    });
    const csv = "﻿" + [cab, ...filas].map((f) => f.map(esc).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const l = document.createElement("a");
    l.href = url;
    l.download = `inventario-ciclico-${c.clase}-${c.iniciado_at.slice(0, 10)}.csv`;
    l.click();
    URL.revokeObjectURL(url);
  };

  // Hoja para contar a mano: lo que se ve en pantalla (mismos filtros), por grupo y en orden alfabetico,
  // con casillas en blanco para cada conteo. Sin la existencia del sistema (conteo a ciegas).
  const [imp, setImp] = useState<{ clase: Clase | "todas"; letra: string; grupo: string; exist: boolean } | null>(null);
  const letraDe = (n: string) => sinAcentos(n.trim()).charAt(0).toUpperCase();
  const gruposTodos = useMemo(() => [...new Set(articulos.map((a) => a.grupo))].sort((x, y) => x.localeCompare(y, "es")), [articulos]);
  const letras = useMemo(() => [...new Set(articulos.map((a) => letraDe(a.nombre)).filter((l) => /[A-Z0-9]/.test(l)))].sort(), [articulos]);
  const paraImprimir = (o: { clase: Clase | "todas"; letra: string; grupo: string; exist: boolean }) =>
    articulos.filter((a) => (o.clase === "todas" || a.clase === o.clase) && (!o.grupo || a.grupo === o.grupo) && (!o.letra || letraDe(a.nombre) === o.letra) && (!o.exist || a.existencia == null || a.existencia > 0));
  const imprimir = (o: { clase: Clase | "todas"; letra: string; grupo: string; exist: boolean }) => {
    const gm = new Map<string, ArticuloAbc[]>();
    for (const a of paraImprimir(o)) gm.set(a.grupo, [...(gm.get(a.grupo) ?? []), a]);
    const grupos = [...gm.entries()];
    const h = (t: unknown) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const n = Math.min(Math.max(ncols, 3), 6);
    const titulo = [o.clase === "todas" ? "Todas las clases" : `Clase ${o.clase}`, o.grupo, o.letra && `Letra ${o.letra}`].filter(Boolean).join(" · ");
    const filtros = o.exist ? "solo con existencia" : "incluye los que no tienen existencia";
    const cols = 5 + n + 2;
    const orden = [...grupos].sort(([x], [y]) => x.localeCompare(y, "es")).map(([g, arts]) => [g, [...arts].sort((x, y) => x.nombre.localeCompare(y.nombre, "es"))] as const);
    const cuerpo = orden.map(([g, arts]) => `
      <tr class="g"><td colspan="${cols}">${h(g)} <span>(${arts.length})</span></td></tr>
      ${arts.map((a) => `<tr><td class="c">${h(a.clave)}</td><td>${h(a.nombre)}</td><td class="u">${h(a.um)}</td><td class="k k${a.clase}">${a.clase}</td>${"<td class=\"b\"></td>".repeat(n)}<td class="b t"></td><td class="o"></td></tr>`).join("")}`).join("");
    const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Hoja de conteo · ${h(titulo)}</title>
      <style>
        @page { size: letter landscape; margin: 10mm; }
        body { font: 10px/1.25 Arial, sans-serif; color: #111; margin: 0; }
        h1 { font-size: 16px; margin: 0 0 2px; }
        .sub { font-size: 11px; color: #444; margin-bottom: 6px; }
        .firma { display: flex; gap: 24px; font-size: 12px; margin: 4px 0 8px; }
        .firma span { flex: 1; border-bottom: 1px solid #000; padding-bottom: 2px; }
        table { width: 100%; border-collapse: collapse; }
        thead { display: table-header-group; }
        th { background: #e5e7eb; font-size: 10px; text-align: left; padding: 4px; border: 1px solid #999; }
        td { border: 1px solid #999; padding: 3px 4px; vertical-align: middle; }
        tr { page-break-inside: avoid; }
        tr.g td { background: #f3f4f6; font-weight: bold; font-size: 11px; border-top: 2px solid #333; }
        tr.g span { font-weight: normal; color: #555; }
        .c { font-family: monospace; white-space: nowrap; width: 1%; }
        .u { width: 1%; white-space: nowrap; }
        .k { width: 1%; text-align: center; font-weight: bold; }
        .b { width: 52px; height: 20px; }
        .t { width: 60px; background: #f9fafb; }
        .o { width: 110px; }
      </style></head><body>
      <h1>Hoja de conteo · Inventario cíclico ABC · ${h(titulo)}</h1>
      <div class="sub">${grupos.reduce((a, [, x]) => a + x.length, 0)} artículos, por grupo y en orden alfabético${filtros ? ` · ${h(filtros)}` : ""} · impresa el ${h(new Date().toLocaleDateString("es-MX", { timeZone: ZONA, day: "numeric", month: "long", year: "numeric" }))}</div>
      <div class="firma"><span>Contó:</span><span>Fecha:</span><span>Hora de inicio:</span><span>Hora de fin:</span></div>
      <table><thead><tr><th>Clave</th><th>Artículo</th><th>U. med.</th><th>Clase</th>${Array.from({ length: n }, (_, i) => `<th>Conteo ${i + 1}</th>`).join("")}<th>Total</th><th>Notas</th></tr></thead>
      <tbody>${cuerpo}</tbody></table>
      <script>window.onload = () => { window.print(); };</script>
      </body></html>`;
    const w = window.open("", "_blank");
    if (!w) return alert("El navegador bloqueó la ventana para imprimir. Permite las ventanas emergentes de este sitio.");
    w.document.open();
    w.document.write(html);
    w.document.close();
  };

  // Enter pasa al mismo renglon de la siguiente fila (como en una hoja de conteo).
  const lista0 = useRef<HTMLDivElement>(null);
  const enter = (e: React.KeyboardEvent<HTMLInputElement>, col: number) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const todos = [...(lista0.current?.querySelectorAll<HTMLInputElement>(`input[data-col="${col}"]`) ?? [])];
    const i = todos.indexOf(e.currentTarget);
    todos[i + 1]?.focus();
    todos[i + 1]?.select();
  };

  return (
    <div className="space-y-4 pb-24">
      {/* Clases: plazo y avance */}
      <div className="grid gap-3 md:grid-cols-3">
        {clases.map(({ clase: k, plazo_dias, frecuencia }) => {
          const c = abierto[k];
          const p = porClase[k];
          const pct = p.conExist ? Math.min(100, Math.round((p.contados / p.conExist) * 100)) : 0;
          const quedan = c ? Math.ceil((new Date(c.limite_at).getTime() - ahora) / DIA) : null;
          const dia = c ? Math.min(plazo_dias, Math.floor((ahora - new Date(c.iniciado_at).getTime()) / DIA) + 1) : null;
          const ce = ultimoCerrado[k];
          return (
            <Card key={k} className={`space-y-3 border p-4 ${COLOR[k].borde}`}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="flex items-center gap-2 text-base font-bold text-slate-900"><span className={`rounded-md px-2 py-0.5 text-sm font-black ${COLOR[k].chip}`}>{k}</span> Clase {k}</p>
                  <p className="mt-0.5 text-xs text-slate-500">{p.total} artículos · {p.conExist} con existencia · Se recomienda contar {frecuencia.toLowerCase()}</p>
                </div>
                <button type="button" onClick={() => { setClase(clase === k ? "todas" : k); }} className={`rounded-md border px-2 py-1 text-xs font-semibold ${clase === k ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 text-slate-700 hover:bg-slate-50"}`}>
                  {clase === k ? "Ver todas" : "Ver solo " + k}
                </button>
              </div>
              {c ? (
                <div className={`rounded-lg px-3 py-2 text-sm ${quedan! < 0 ? "bg-red-50 text-red-800" : quedan! <= 3 ? "bg-amber-50 text-amber-900" : "bg-slate-50 text-slate-700"}`}>
                  <p className="font-semibold">
                    {quedan! < 0 ? `Se pasó del plazo por ${-quedan!} día(s)` : quedan === 0 ? "Hoy es el último día" : `Quedan ${quedan} día(s) · día ${dia} de ${plazo_dias}`}
                  </p>
                  <p className="text-xs">Empezó el {fecha(c.iniciado_at)} · tiempo máximo: {plazo_dias} días (hasta el {fecha(c.limite_at)})</p>
                </div>
              ) : (
                <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
                  <p className="font-semibold">Sin empezar</p>
                  <p className="text-xs">Tiempo máximo: {plazo_dias} días a partir del primer número que guardes de esta clase.</p>
                </div>
              )}
              <div>
                <div className="flex justify-between text-xs text-slate-600"><span>Contados en este ciclo</span><span className="font-semibold tabular-nums">{p.contados} de {p.conExist} ({pct}%)</span></div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100"><div className={`h-full ${pct === 100 ? "bg-green-600" : COLOR[k].barra}`} style={{ width: `${pct}%` }} /></div>
              </div>
              <div className="flex flex-wrap gap-2">
                {c && <button type="button" onClick={() => descargar(c)} className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">⬇ Descargar este ciclo</button>}
                {!c && ce && <button type="button" onClick={() => descargar(ce)} className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">⬇ Último ciclo ({fecha(ce.iniciado_at)})</button>}
                {c && captura && (cerrando === k ? (
                  <span className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-slate-700">¿Terminar la clase {k}?</span>
                    <button type="button" disabled={pend} onClick={() => cerrar(k)} className="rounded-md bg-green-600 px-2.5 py-1.5 font-semibold text-white hover:bg-green-700 disabled:opacity-50">Sí, terminar</button>
                    <button type="button" onClick={() => setCerrando(null)} className="rounded-md border border-slate-300 px-2.5 py-1.5 font-semibold text-slate-600">No</button>
                  </span>
                ) : (
                  <button type="button" onClick={() => setCerrando(k)} className="rounded-md border border-green-600 px-2.5 py-1.5 text-xs font-semibold text-green-700 hover:bg-green-50">✓ Terminé de contar la {k}</button>
                ))}
              </div>
            </Card>
          );
        })}
      </div>

      {/* Filtros */}
      <Card className="space-y-3 p-3">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Buscar por código o nombre (ej. nitrilo M, GNPF, bata)"
          className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base sm:text-sm"
        />
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {(["todas", "A", "B", "C"] as const).map((k) => (
            <button key={k} type="button" onClick={() => setClase(k)} className={`rounded-full border px-3 py-1 font-semibold ${clase === k ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 text-slate-700 hover:bg-slate-50"}`}>
              {k === "todas" ? "Todas" : `Clase ${k}`}
            </button>
          ))}
          <label className="ml-1 flex items-center gap-1.5 text-slate-600"><input type="checkbox" checked={soloExist} onChange={(e) => setSoloExist(e.target.checked)} /> Solo con existencia</label>
          <label className="flex items-center gap-1.5 text-slate-600"><input type="checkbox" checked={soloPend} onChange={(e) => setSoloPend(e.target.checked)} /> Solo los que faltan</label>
          {captura && (
            <span className="ml-auto flex items-center gap-1.5">
              <span className="text-xs text-slate-500">{ncols} columnas</span>
              <button type="button" onClick={() => setNcols((n) => Math.min(30, n + 1))} className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50">+ Columna</button>
              {ncols > Math.max(1, maxGuardado) && <button type="button" onClick={() => setNcols((n) => n - 1)} className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50">− Columna</button>}
            </span>
          )}
        </div>
        <p className="text-xs text-slate-500">
          <button type="button" onClick={() => setImp(imp ? null : { clase, letra: "", grupo: "", exist: soloExist })} className={`mr-2 inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-semibold ${imp ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>🖨 Imprimir hoja de conteo</button>
          {lista.length} artículo(s) · juntados por grupo, como están en el almacén.{captura && " Puedes llenar cualquier clase; cada columna es un conteo parcial y se suman. Enter pasa al siguiente."}
        </p>
        {imp && (
          <div className="space-y-3 rounded-lg border-2 border-slate-800 bg-slate-50 p-3 text-sm">
            <p className="font-bold text-slate-900">¿Qué quieres imprimir?</p>
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-24 text-xs font-semibold text-slate-600">Clasificación</span>
              {(["todas", "A", "B", "C"] as const).map((k) => (
                <button key={k} type="button" onClick={() => setImp({ ...imp, clase: k })} className={`rounded-full border px-3 py-1 font-semibold ${imp.clase === k ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 bg-white text-slate-700"}`}>{k === "todas" ? "Todas" : `Clase ${k}`}</button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="w-24 text-xs font-semibold text-slate-600">Letra</span>
              <button type="button" onClick={() => setImp({ ...imp, letra: "" })} className={`rounded-full border px-3 py-1 font-semibold ${!imp.letra ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 bg-white text-slate-700"}`}>Todas</button>
              {letras.map((l) => {
                const hay = paraImprimir({ ...imp, letra: l }).length;
                return (
                  <button key={l} type="button" disabled={!hay} onClick={() => setImp({ ...imp, letra: l })} className={`h-8 min-w-8 rounded-md border px-2 font-bold ${imp.letra === l ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 bg-white text-slate-700"} disabled:opacity-30`}>{l}</button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="w-24 text-xs font-semibold text-slate-600">Categoría</span>
              <button type="button" onClick={() => setImp({ ...imp, grupo: "" })} className={`rounded-full border px-3 py-1 font-semibold ${!imp.grupo ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 bg-white text-slate-700"}`}>Todas</button>
              {gruposTodos.map((g) => {
                const hay = paraImprimir({ ...imp, grupo: g }).length;
                if (!hay && imp.grupo !== g) return null;
                return (
                  <button key={g} type="button" disabled={!hay} onClick={() => setImp({ ...imp, grupo: g, letra: "" })} className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${imp.grupo === g ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 bg-white text-slate-700"} disabled:opacity-30`}>
                    {g} <span className="opacity-60">{hay}</span>
                  </button>
                );
              })}
            </div>
            <label className="flex items-center gap-2 text-slate-700"><input type="checkbox" checked={imp.exist} onChange={(e) => setImp({ ...imp, exist: e.target.checked })} /> Solo con existencia</label>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" disabled={!paraImprimir(imp).length} onClick={() => imprimir(imp)} className="rounded-md bg-slate-800 px-4 py-2 font-bold text-white hover:bg-slate-900 disabled:opacity-40">🖨 Imprimir {paraImprimir(imp).length} artículo(s)</button>
              <button type="button" onClick={() => setImp(null)} className="text-slate-500 underline">Cancelar</button>
            </div>
          </div>
        )}
      </Card>

      {/* Lista por grupo */}
      <div ref={lista0} className="space-y-4">
        {grupos.length === 0 && <Card className="p-6 text-center text-sm text-slate-500">No hay artículos con esa búsqueda.</Card>}
        {grupos.map(([g, arts]) => {
          const hechos = arts.filter((a) => actual.has(a.clave)).length;
          return (
            <section key={g} className="rounded-xl border border-slate-200 bg-white">
              <header className="sticky top-14 z-10 flex items-center justify-between rounded-t-xl border-b border-slate-200 bg-slate-50/95 px-3 py-2 backdrop-blur">
                <h3 className="text-sm font-bold text-slate-800">{g}</h3>
                <span className="text-xs text-slate-500">{hechos} de {arts.length} contados</span>
              </header>
              <ul className="divide-y divide-slate-100">
                {arts.map((a) => {
                  const v = valores(a.clave);
                  const tot = suma(v);
                  const guardado = actual.get(a.clave);
                  const cambiado = sucio.has(a.clave);
                  const lleno = v.some((s) => s.trim() !== "");
                  const dif = a.existencia != null && guardado ? guardado.total - a.existencia : null;
                  return (
                    <li key={a.clave} className={`flex flex-col gap-2 px-3 py-2.5 lg:flex-row lg:items-center ${cambiado ? "bg-amber-50" : guardado ? "bg-green-50/40" : ""}`}>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm leading-snug text-slate-900">
                          <span className={`mr-1.5 inline-block rounded px-1.5 text-[11px] font-black ${COLOR[a.clase].chip}`}>{a.clase}</span>
                          {a.nombre}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500">
                          <span className="font-mono font-semibold text-slate-700">{a.clave}</span>{a.um && <> · {a.um}</>}
                          {guardado?.guardado_at && <> · <span className="text-green-700">guardado {fecha(guardado.guardado_at, true)}</span></>}
                          {verSistema && <> · sistema {a.existencia == null ? "sin dato" : num(a.existencia)}</>}
                          {verSistema && dif != null && <> · <b className={dif === 0 ? "text-green-700" : "text-red-700"}>{dif > 0 ? "+" : ""}{num(dif)}</b></>}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {captura ? v.map((x, i) => (
                          <input
                            key={i}
                            data-col={i}
                            inputMode="decimal"
                            value={x}
                            onChange={(e) => cambiar(a.clave, i, e.target.value)}
                            onKeyDown={(e) => enter(e, i)}
                            onFocus={(e) => e.currentTarget.select()}
                            placeholder={String(i + 1)}
                            aria-label={`Conteo ${i + 1} de ${a.clave}`}
                            className="h-10 w-16 rounded-md border border-slate-300 px-2 text-right text-base tabular-nums placeholder:text-slate-300 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200 sm:w-[4.5rem]"
                          />
                        )) : guardado ? (
                          <span className="text-xs tabular-nums text-slate-500">{guardado.columnas.map(num).join(" + ")}</span>
                        ) : null}
                        <span className={`ml-1 min-w-[4.5rem] text-right text-base font-bold tabular-nums ${lleno || guardado ? "text-slate-900" : "text-slate-300"}`}>
                          = {captura ? (lleno ? num(tot) : "—") : guardado ? num(guardado.total) : "—"}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>

      {/* Historial de guardados */}
      <Card className="p-3">
        <button type="button" onClick={() => setVerHist((x) => !x)} className="flex w-full items-center justify-between text-sm font-semibold text-slate-800">
          <span>Guardados ({guardados.length})</span><span className="text-slate-400">{verHist ? "▲" : "▼"}</span>
        </button>
        {verHist && (
          <ul className="mt-2 divide-y divide-slate-100 text-sm">
            {guardados.length === 0 && <li className="py-2 text-slate-500">Todavía no se guarda ningún conteo.</li>}
            {guardados.map((g) => (
              <li key={g.id} className="flex justify-between gap-2 py-1.5">
                <span className="tabular-nums text-slate-700">{fecha(g.guardado_at, true)}</span>
                <span className="text-slate-500">{g.guardado_nombre ?? "-"} · {g.renglones} artículo(s)</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Barra de guardar */}
      {captura && (sucio.size > 0 || msg) && (
        <div className="fixed inset-x-0 bottom-16 z-30 px-3 lg:bottom-4">
          <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-3 shadow-xl">
            <p className={`flex-1 text-sm ${msg ? (msg.ok ? "font-semibold text-green-700" : "font-semibold text-red-700") : "text-slate-700"}`}>
              {msg ? msg.t : `${sucio.size} artículo(s) con cambios sin guardar`}
            </p>
            {sucio.size > 0 && (
              <>
                <button type="button" onClick={() => { setEdits({}); setMsg(null); }} className="rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-600">Deshacer</button>
                <button type="button" disabled={pend} onClick={guardar} className="rounded-md bg-green-600 px-4 py-2 text-sm font-bold text-white hover:bg-green-700 disabled:opacity-50">
                  {pend ? "Guardando…" : `Guardar ${sucio.size}`}
                </button>
              </>
            )}
            {msg && !sucio.size && <button type="button" onClick={() => setMsg(null)} className="text-sm text-slate-400">✕</button>}
          </div>
        </div>
      )}
    </div>
  );
}
