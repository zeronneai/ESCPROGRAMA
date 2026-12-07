"use client";

/**
 * Gafete de ESC (vertical, tamano credencial 54 x 86 mm): logo, foto, nombre, puesto y el QR unico de la
 * persona para el checador. Se arma como SVG (se ve igual en pantalla, al imprimir y al descargar).
 */
export const W = 540;
export const H = 860;
let n = 0;
const uid = () => `g${Date.now().toString(36)}${(n++).toString(36)}`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

let logo: Promise<string> | null = null;
/** El logo como data URL (para que tambien salga al descargar la imagen). */
function logoData(): Promise<string> {
  logo ??= fetch("/logo-esc.png")
    .then((r) => r.blob())
    .then((b) => new Promise<string>((ok) => { const f = new FileReader(); f.onload = () => ok(String(f.result)); f.readAsDataURL(b); }))
    .catch(() => "");
  return logo;
}

/** Parte el puesto en renglones que quepan (midiendo con el espaciado entre letras). */
function envolverPuesto(t: string, px: number, ancho: (t: string, px: number) => number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const p of t.split(" ")) {
    const prueba = cur ? `${cur} ${p}` : p;
    if (ancho(prueba, px) > 470 && cur) { out.push(cur); cur = p; } else cur = prueba;
  }
  if (cur) out.push(cur);
  return out;
}


/**
 * Diseno comun: banda azul arriba con un espacio libre para la perforacion del portagafete (la ranura se
 * marca tenue), el logo abajo de esa ranura, y banda azul abajo.
 */
const RANURA = `<rect x="200" y="30" width="140" height="26" rx="13" fill="#ffffff" opacity="0.22"/>`;
function defs(u: string) {
  return `<defs>
    <linearGradient id="b-${u}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1e3a8a"/><stop offset="1" stop-color="#2563eb"/></linearGradient>
    <linearGradient id="f-${u}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e2e8f0"/><stop offset="1" stop-color="#cbd5e1"/></linearGradient>
    <clipPath id="t-${u}"><rect width="${W}" height="${H}" rx="30"/></clipPath>
    <clipPath id="c-${u}"><circle cx="270" cy="306" r="122"/></clipPath>
  </defs>`;
}
const logoImg = (lg: string, x: number, y: number, w: number, h: number) =>
  lg ? `<image href="${lg}" xlink:href="${lg}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet"/>` : "";

export async function gafeteSvg({ nombre, puesto, token, foto }: { nombre: string; puesto: string; token: string; foto?: string | null }): Promise<string> {
  const QR = (await import("qrcode")).default;
  const qr = await QR.toString(`ESC-CHK:${token}`, { type: "svg", errorCorrectionLevel: "M", margin: 0, color: { dark: "#0f172a", light: "#ffffff" } });
  const qrInner = qr.replace(/^[\s\S]*?<svg[^>]*viewBox="([^"]+)"[^>]*>/, (_m, vb) => `<svg x="175" y="582" width="190" height="190" viewBox="${vb}" shape-rendering="crispEdges">`);
  const lg = await logoData();
  // Nombre y puesto: se buscan los tamanos mas grandes que quepan (ancho 470 y alto entre la foto y el QR).
  const P = puesto.toUpperCase();
  const anchoPuesto = (t: string, px: number) => medir(t, px, "700") + Math.max(0, t.length - 1) * px * 0.12;
  let lineas: string[] = [nombre];
  let tam = 42;
  let pLineas: string[] = [P];
  let ps = 20;
  // Primero se busca que el puesto quede de 16 o mas (legible impreso); si no cabe, se baja.
  fuera: for (const minPs of [16, 13]) {
    for (tam = 42; tam >= 26; tam -= 2) {
      lineas = envolver(nombre, tam, "800", 470);
      if (lineas.length > 2) continue;
      for (ps = 20; ps >= minPs; ps -= 1) {
        pLineas = anchoPuesto(P, ps) <= 470 ? [P] : envolverPuesto(P, ps, anchoPuesto);
        if (pLineas.length > 2 || pLineas.some((l) => anchoPuesto(l, ps) > 470)) continue;
        if (lineas.length * tam * 1.08 + 10 + pLineas.length * ps * 1.3 <= 120) break fuera;
      }
    }
  }
  const alto = lineas.length * tam * 1.08 + 10 + pLineas.length * ps * 1.3;
  const yNombre = 444 + (122 - alto) / 2 + tam * 0.85;
  const yPuesto = yNombre + (lineas.length - 1) * tam * 1.08 + 10 + ps * 1.15;
  const u = uid();
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  ${defs(u)}
  <g clip-path="url(#t-${u})">
    <rect width="${W}" height="${H}" fill="#ffffff"/>
    <path d="M0 0H${W}V262C400 300 140 230 0 284Z" fill="url(#b-${u})"/>
    <path d="M0 284C140 230 400 300 ${W} 262V276C400 314 140 244 0 298Z" fill="#93c5fd" opacity="0.55"/>
    ${RANURA}
    <rect x="166" y="66" width="208" height="62" rx="14" fill="#ffffff"/>
    ${logoImg(lg, 178, 73, 184, 48)}
    <circle cx="270" cy="306" r="132" fill="#ffffff"/>
    <g clip-path="url(#c-${u})">
      ${foto
        ? `<image href="${foto}" xlink:href="${foto}" x="148" y="184" width="244" height="244" preserveAspectRatio="xMidYMid slice"/>`
        : `<rect x="148" y="184" width="244" height="244" fill="url(#f-${u})"/>
      <circle cx="270" cy="280" r="52" fill="#94a3b8"/>
      <path d="M164 428C174 362 218 338 270 338C322 338 366 362 376 428Z" fill="#94a3b8"/>`}
    </g>
    <circle cx="270" cy="306" r="122" fill="none" stroke="#2563eb" stroke-width="5"/>
    ${lineas.map((l, i) => `<text x="270" y="${(yNombre + i * tam * 1.08).toFixed(1)}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="${tam}" font-weight="800" fill="#0f172a">${esc(l)}</text>`).join("")}
    ${pLineas.map((l, i) => `<text x="270" y="${(yPuesto + i * ps * 1.3).toFixed(1)}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="${ps}" font-weight="700" letter-spacing="${(ps * 0.12).toFixed(1)}" fill="#2563eb">${esc(l)}</text>`).join("")}
    <rect x="160" y="567" width="220" height="220" rx="18" fill="#ffffff" stroke="#e2e8f0" stroke-width="3"/>
    ${qrInner}
    <text x="270" y="808" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="14" fill="#64748b">Checa tu entrada con este código · ${esc(token.slice(-6))}</text>
    <rect y="${H - 34}" width="${W}" height="34" fill="url(#b-${u})"/>
    <text x="270" y="${H - 11}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="16" font-weight="700" letter-spacing="4" fill="#ffffff">ESC REPRESENTACIONES</text>
  </g>
</svg>`;
}

/** Convierte el SVG del gafete a PNG (alta resolucion, ~300 dpi) y lo descarga. */
export async function descargarPng(svg: string, archivo: string) {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const img = new Image();
    await new Promise((ok, mal) => { img.onload = ok; img.onerror = mal; img.src = url; });
    const k = 1016 / H;
    const c = document.createElement("canvas");
    c.width = Math.round(W * k);
    c.height = Math.round(H * k);
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0, c.width, c.height);
    const a = document.createElement("a");
    a.href = c.toDataURL("image/png");
    a.download = archivo;
    a.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}


// ---------------------------------------------------------------------------------------------------------
// Texto que se acomoda solo: se mide con el navegador, se justifica y se busca la letra mas grande que quepa.
type Bloque =
  | { t: "titulo"; texto: string }
  | { t: "texto"; texto: string; italica?: boolean; fuerte?: boolean; escala?: number; centrado?: boolean }
  | { t: "vineta"; texto: string }
  | { t: "valor"; titulo: string; texto: string }
  | { t: "espacio"; h: number };

let ctx: CanvasRenderingContext2D | null = null;
const fuente = (px: number, peso: string, italica = false) => `${italica ? "italic " : ""}${peso} ${px}px Arial, Helvetica, sans-serif`;
function medir(t: string, px: number, peso: string, italica = false) {
  ctx ??= document.createElement("canvas").getContext("2d")!;
  ctx.font = fuente(px, peso, italica);
  return ctx.measureText(t).width;
}
function envolver(texto: string, px: number, peso: string, ancho: number, italica = false): string[] {
  const out: string[] = [];
  let cur = "";
  for (const p of texto.split(/\s+/).filter(Boolean)) {
    const prueba = cur ? `${cur} ${p}` : p;
    if (medir(prueba, px, peso, italica) > ancho && cur) { out.push(cur); cur = p; } else cur = prueba;
  }
  if (cur) out.push(cur);
  return out;
}

/** Un renglon de texto; justificado = las palabras se reparten a todo lo ancho (menos el ultimo renglon). */
function renglon(txt: string, x: number, y: number, ancho: number, size: number, peso: string, fill: string, o: { ital?: boolean; justificar?: boolean; centrar?: boolean } = {}) {
  const attrs = `font-family="Arial, Helvetica, sans-serif" font-size="${size.toFixed(2)}" font-weight="${peso}"${o.ital ? ' font-style="italic"' : ""} fill="${fill}"`;
  if (o.centrar) return `<text x="${(x + ancho / 2).toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" ${attrs}>${esc(txt)}</text>`;
  const palabras = txt.split(" ");
  if (!o.justificar || palabras.length < 2) return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" ${attrs}>${esc(txt)}</text>`;
  const anchos = palabras.map((p) => medir(p, size, peso, o.ital));
  const hueco = (ancho - anchos.reduce((a, b) => a + b, 0)) / (palabras.length - 1);
  // Si el hueco queda exagerado (renglon muy corto) no se justifica.
  if (hueco > size * 1.6) return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" ${attrs}>${esc(txt)}</text>`;
  let xx = x;
  const spans = palabras.map((p, i) => { const s = `<tspan x="${xx.toFixed(1)}">${esc(p)}</tspan>`; xx += anchos[i] + hueco; return s; });
  return `<text y="${y.toFixed(1)}" ${attrs}>${spans.join("")}</text>`;
}

function componer(bloques: Bloque[], x: number, y: number, w: number, h: number, max = 22, color = "#1e293b"): string {
  for (let s = max; s >= 9; s -= 0.25) {
    const lh = s * 1.24;
    let yy = y;
    const out: string[] = [];
    const parrafo = (texto: string, xx: number, ancho: number, size: number, peso: string, fill: string, ital = false, centrar = false) => {
      const ls = envolver(texto, size, peso, ancho, ital);
      ls.forEach((l, k) => out.push(renglon(l, xx, (yy += size * 1.24), ancho, size, peso, fill, { ital, centrar, justificar: k < ls.length - 1 })));
      return ls.length;
    };
    for (const b of bloques) {
      if (b.t === "espacio") { yy += b.h * s; continue; }
      if (b.t === "titulo") {
        yy += s * 0.4;
        parrafo(b.texto.toUpperCase(), x, w, s * 1.12, "800", "#1d4ed8");
        out.push(`<rect x="${x}" y="${(yy + s * 0.3).toFixed(1)}" width="${Math.min(w, s * 4)}" height="${(s * 0.16).toFixed(1)}" rx="1" fill="#93c5fd"/>`);
        yy += s * 0.55;
      } else if (b.t === "texto") {
        const k = b.escala ?? 1;
        parrafo(b.texto, x, w, s * k, b.fuerte ? "700" : "400", b.fuerte ? "#0f172a" : color, b.italica, b.centrado);
        yy += s * 0.32;
      } else if (b.t === "vineta") {
        const y0 = yy;
        parrafo(b.texto, x + s * 1.1, w - s * 1.1, s, "400", color);
        out.push(`<circle cx="${x + s * 0.32}" cy="${(y0 + lh * 0.7).toFixed(1)}" r="${(s * 0.18).toFixed(1)}" fill="#2563eb"/>`);
        yy += s * 0.18;
      } else {
        parrafo(b.titulo, x, w, s, "800", "#0f172a");
        parrafo(b.texto, x, w, s * 0.92, "400", color);
        yy += s * 0.36;
      }
    }
    if (yy - y <= h || s <= 9) return out.join("\n");
  }
  return "";
}

/** Marco de la vuelta e institucional: ranura libre arriba, logo, titulo y banda de abajo. Cuerpo desde y = 200. */
async function marco(titulo: string, cuerpo: string, pie: string): Promise<string> {
  const lg = await logoData();
  const u = uid();
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  ${defs(u)}
  <g clip-path="url(#t-${u})">
    <rect width="${W}" height="${H}" fill="#ffffff"/>
    <path d="M0 0H${W}V156C400 186 140 140 0 176Z" fill="url(#b-${u})"/>
    <path d="M0 176C140 140 400 186 ${W} 156V166C400 196 140 150 0 186Z" fill="#93c5fd" opacity="0.55"/>
    ${RANURA}
    <rect x="28" y="84" width="150" height="50" rx="10" fill="#ffffff"/>
    ${logoImg(lg, 36, 89, 134, 40)}
    <text x="${W - 28}" y="118" text-anchor="end" font-family="Arial, Helvetica, sans-serif" font-size="22" font-weight="800" fill="#ffffff">${esc(titulo)}</text>
    ${cuerpo}
    <rect y="${H - 34}" width="${W}" height="34" fill="url(#b-${u})"/>
    <text x="270" y="${H - 11}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="14" font-weight="700" letter-spacing="3" fill="#ffffff">${esc(pie)}</text>
  </g>
</svg>`;
}

/** Textos del gafete institucional (iguales para todos). */
export const INSTITUCIONAL = {
  politica: [
    "ESC Representaciones, somos una empresa que se dedica a la comercialización y distribución de una extensa variedad de productos, brindando soluciones confiables a la industria, siendo entre otros productos de limpieza e higiene para procesos productivos y artículos para la construcción, ofreciendo buena calidad, precios competitivos y un servicio cercano.",
    "Esta convicción ha impulsado a la Dirección de ESC Representaciones a implementar un modelo de gestión en cumplimiento de los requisitos de la norma ISO 9001:2015 y a una política de calidad que refuerce toda la actividad de la empresa y compromiso con las partes interesadas.",
    "Nuestro compromiso es mantener un alto nivel de calidad en la prestación de servicios como proveedor de una extensa variedad de productos a nuestros actuales y potenciales clientes conforme a los establecido en las normas de calidad y lineamientos gubernamentales.",
  ],
  objetivos: [
    "Disponer de recursos humanos fomentándoles el desarrollo de las competencias para un adecuado servicio.",
    "Cumplir con la legislación aplicable a la actividad de la empresa.",
    "Promover una cultura de calidad con nuestro personal y aliados comerciales incentivando la mejora continua en los procesos.",
    "Realizar alianzas con entidades nacionales e internacionales para ampliar la disponibilidad de artículos para nuestros clientes.",
    "Evaluar y mejorar los procesos operativos de forma continua para cubrir nuestras necesidades.",
    "Expandir y consolidar la cartera de clientes de la empresa implementando acciones estratégicas para la retención del portafolio activo y la incorporación de nuevas oportunidades de negocio.",
  ],
  lema: "Protegemos a quienes Producen y Reforzamos a los que Construyen",
  mision: [
    "Somos el eslabón al que la industria recurre para sostener que la operación no pare.",
    "Como grupo de empresas, generamos bienestar para Colaboradores y Accionistas, trascendiendo e impactando positivamente en las comunidades donde participamos.",
  ],
  vision: "Crecer en ventas y utilidades 2.5 veces para el 2031, siendo reconocidos como líderes en nuestros mercados y como un gran lugar para trabajar.",
  valores: [
    ["Con Amor y a la Primera", "Ponemos actitud y cuidamos el detalle para entregar bien desde la primera vez. No reprocesamos, no entregamos a medias, y le echamos ganas, aunque nadie nos vea."],
    ["Lo Cuidamos como Nuestro", "Usamos los recursos como si fueran propios: evitamos el desperdicio, cuidamos el gasto y buscamos la forma más eficiente de trabajar para que el negocio siga fuerte y sano."],
    ["De Frente y Sin Rodeos", "Decimos las cosas como son, aunque incomode. Reconocemos el error en lugar de esconderlo y cumplimos lo que prometemos."],
    ["Un Solo Engranaje", "Cumplimos nuestra parte sin que nos lo pidan y ayudamos al de junto (compañero, cliente o proveedor) a sacar el trabajo. Sabemos que, si una pieza falla, se para toda la máquina."],
    ["Qué No Pare tu Operación", "Contestamos rápido, resolvemos y damos la cara al cliente. Nos adelantamos a lo que necesita para que su operación nunca se detenga."],
  ] as [string, string][],
};

/** Gafete institucional. Frente: politica de calidad y objetivos. Vuelta: mision, vision y valores. */
export async function institucionalSvg(lado: "frente" | "vuelta"): Promise<string> {
  const I = INSTITUCIONAL;
  if (lado === "frente") {
    const cuerpo = componer(
      [
        { t: "titulo", texto: "Política de gestión de calidad" },
        ...I.politica.map((texto) => ({ t: "texto" as const, texto })),
        { t: "titulo", texto: "Objetivos generales" },
        ...I.objetivos.map((texto) => ({ t: "vineta" as const, texto })),
      ],
      30, 196, W - 60, H - 34 - 196 - 16,
    );
    return marco("Calidad", cuerpo, "ISO 9001:2015");
  }
  const cuerpo = componer(
    [
      { t: "titulo", texto: "Misión" },
      { t: "texto", texto: I.lema, fuerte: true, italica: true, escala: 1.12 },
      ...I.mision.map((texto) => ({ t: "texto" as const, texto })),
      { t: "titulo", texto: "Visión" },
      { t: "texto", texto: I.vision },
      { t: "titulo", texto: "Valores" },
      ...I.valores.map(([titulo, texto]) => ({ t: "valor" as const, titulo, texto })),
    ],
    30, 196, W - 60, H - 34 - 196 - 16,
  );
  return marco("Nuestra esencia", cuerpo, "ESC REPRESENTACIONES · RFC ERE060228NLA");
}

export interface DatosVuelta { emergencia_nombre?: string; emergencia_parentesco?: string; emergencia_telefono?: string; sangre?: string; alergias?: string; curp?: string; nss?: string }
export const EMPRESA = { nombre: "ESC Representaciones", rfc: "ERE060228NLA", direccion: "Ave. Heroico Colegio Militar No. 5910-C, Col. Nombre de Dios, C.P. 31105, Chihuahua, Chih., México", telefono: "(614) 424-6200", web: "www.elsauz.com" };

/** Vuelta del gafete personal: datos de la persona (contacto de emergencia) y de la empresa. */
export async function vueltaSvg({ nombre, datos }: { nombre: string; datos?: DatosVuelta | null }): Promise<string> {
  const d = datos ?? {};
  const fila = (y: number, etiqueta: string, valor: string | undefined, grande = false) =>
    `<text x="40" y="${y}" font-family="Arial, Helvetica, sans-serif" font-size="14" font-weight="700" letter-spacing="1.5" fill="#64748b">${esc(etiqueta.toUpperCase())}</text>
     <text x="40" y="${y + (grande ? 34 : 29)}" font-family="Arial, Helvetica, sans-serif" font-size="${grande ? 30 : 23}" font-weight="${grande ? 800 : 700}" fill="${valor ? "#0f172a" : "#cbd5e1"}">${esc(valor || "________________")}</text>`;
  const emergencia = `
    <rect x="22" y="196" width="${W - 44}" height="300" rx="20" fill="#fef2f2" stroke="#fecaca" stroke-width="3"/>
    <text x="270" y="232" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="21" font-weight="800" fill="#b91c1c">EN CASO DE EMERGENCIA AVISAR A</text>
    ${fila(264, "Nombre", d.emergencia_nombre)}
    ${fila(330, "Parentesco", d.emergencia_parentesco)}
    ${fila(394, "Teléfono", d.emergencia_telefono, true)}
    <line x1="40" y1="446" x2="${W - 40}" y2="446" stroke="#fecaca" stroke-width="2"/>
    <text x="40" y="476" font-family="Arial, Helvetica, sans-serif" font-size="17" font-weight="700" fill="#7f1d1d">Sangre: ${esc(d.sangre || "___")}</text>
    <text x="170" y="476" font-family="Arial, Helvetica, sans-serif" font-size="17" fill="#7f1d1d">Alergias: ${esc((d.alergias || "ninguna registrada").slice(0, 34))}</text>
    <rect x="22" y="508" width="${W - 44}" height="78" rx="16" fill="#f8fafc" stroke="#e2e8f0" stroke-width="3"/>
    <text x="40" y="536" font-family="Arial, Helvetica, sans-serif" font-size="13" font-weight="700" letter-spacing="1.5" fill="#64748b">CURP</text>
    <text x="40" y="566" font-family="'Courier New', monospace" font-size="20" font-weight="700" fill="${d.curp ? "#0f172a" : "#cbd5e1"}">${esc(d.curp || "__________________")}</text>
    <text x="350" y="536" font-family="Arial, Helvetica, sans-serif" font-size="13" font-weight="700" letter-spacing="1.5" fill="#64748b">NSS</text>
    <text x="350" y="566" font-family="'Courier New', monospace" font-size="20" font-weight="700" fill="${d.nss ? "#0f172a" : "#cbd5e1"}">${esc(d.nss || "___________")}</text>`;
  const empresa = componer(
    [
      { t: "texto", texto: "Este gafete es personal e intransferible y debe portarse a la vista dentro de las instalaciones y con clientes." },
      { t: "texto", texto: "Si lo encuentras, por favor devuélvelo a:", fuerte: true },
      { t: "texto", texto: `${EMPRESA.nombre} (RFC ${EMPRESA.rfc}), ${EMPRESA.direccion}.` },
      { t: "texto", texto: `Tel. ${EMPRESA.telefono} · ${EMPRESA.web}`, fuerte: true, centrado: true },
    ],
    32, 600, W - 64, H - 34 - 600 - 12, 17, "#334155",
  );
  return marco(nombre.split(/\s+/).slice(0, 2).join(" "), emergencia + empresa, "ESC REPRESENTACIONES");
}

/**
 * Hoja carta para imprimir gafetes a tamano real (54 x 86 mm), 6 por hoja. Con vuelta: la hoja de vueltas
 * va despues y en espejo (para imprimir a doble cara volteando por el lado largo).
 */
export function imprimirGafetes(gafetes: (string | { frente: string; vuelta?: string | null })[]) {
  const pares = gafetes.map((g) => (typeof g === "string" ? { frente: g, vuelta: null } : { frente: g.frente, vuelta: g.vuelta ?? null }));
  const hojas: string[] = [];
  for (let i = 0; i < pares.length; i += 6) {
    const grupo = pares.slice(i, i + 6);
    hojas.push(`<section class="hoja">${grupo.map((p) => `<div class="g">${p.frente}</div>`).join("")}</section>`);
    if (grupo.some((p) => p.vuelta)) {
      // Cada renglon de 3 se invierte para que la vuelta caiga detras de su frente.
      const filas: string[] = [];
      for (let r = 0; r < grupo.length; r += 3) {
        const fila = grupo.slice(r, r + 3);
        while (fila.length < 3) fila.push({ frente: "", vuelta: null });
        filas.push(fila.reverse().map((p) => (p.frente ? `<div class="g">${p.vuelta ?? ""}</div>` : `<div class="g vacio"></div>`)).join(""));
      }
      hojas.push(`<section class="hoja">${filas.join("")}</section>`);
    }
  }
  const w = window.open("", "_blank");
  if (!w) return alert("El navegador bloqueó la ventana para imprimir. Permite las ventanas emergentes de este sitio.");
  w.document.open();
  w.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Gafetes ESC</title><style>
    @page { size: letter; margin: 0; }
    body { margin: 0; font-family: Arial, sans-serif; }
    .hoja { width: 215.9mm; height: 279.4mm; box-sizing: border-box; padding: 14mm 18mm; display: grid; grid-template-columns: repeat(3, 54mm); grid-auto-rows: 86mm; gap: 8mm 9mm; justify-content: center; align-content: start; page-break-after: always; }
    .g > svg { width: 54mm; height: 86mm; display: block; outline: 0.2mm dashed #cbd5e1; border-radius: 3mm; }
    .vacio { visibility: hidden; }
  </style></head><body>${hojas.join("")}<script>window.onload = () => setTimeout(() => window.print(), 300);</script></body></html>`);
  w.document.close();
}
