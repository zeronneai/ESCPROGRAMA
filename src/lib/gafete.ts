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

/** Parte el nombre en maximo 2 renglones. */
function renglones(nombre: string, max = 18): string[] {
  const ps = nombre.trim().split(/\s+/);
  const out: string[] = [];
  let cur = "";
  for (const p of ps) {
    if ((cur + " " + p).trim().length > max && cur) { out.push(cur); cur = p; } else cur = (cur + " " + p).trim();
  }
  if (cur) out.push(cur);
  return out.length > 2 ? [out[0], out.slice(1).join(" ")] : out;
}

export async function gafeteSvg({ nombre, puesto, token, foto }: { nombre: string; puesto: string; token: string; foto?: string | null }): Promise<string> {
  const QR = (await import("qrcode")).default;
  const qr = await QR.toString(`ESC-CHK:${token}`, { type: "svg", errorCorrectionLevel: "M", margin: 0, color: { dark: "#0f172a", light: "#ffffff" } });
  const qrInner = qr.replace(/^[\s\S]*?<svg[^>]*viewBox="([^"]+)"[^>]*>/, (_m, vb) => `<svg x="165" y="525" width="210" height="210" viewBox="${vb}" shape-rendering="crispEdges">`);
  const lg = await logoData();
  const lineas = renglones(nombre);
  const tam = lineas.some((l) => l.length > 15) ? 38 : 44;
  const yNombre = lineas.length > 1 ? 400 : 418;
  const u = uid();
  return (`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <defs>
    <linearGradient id="banda" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1e3a8a"/><stop offset="1" stop-color="#2563eb"/></linearGradient>
    <linearGradient id="foto" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e2e8f0"/><stop offset="1" stop-color="#cbd5e1"/></linearGradient>
    <clipPath id="tarjeta"><rect width="${W}" height="${H}" rx="30"/></clipPath>
    <clipPath id="circulo"><circle cx="270" cy="245" r="100"/></clipPath>
  </defs>
  <g clip-path="url(#tarjeta)">
    <rect width="${W}" height="${H}" fill="#ffffff"/>
    <path d="M0 0H${W}V200C400 250 140 170 0 230Z" fill="url(#banda)"/>
    <path d="M0 230C140 170 400 250 ${W} 200V214C400 266 140 186 0 246Z" fill="#93c5fd" opacity="0.55"/>
    <rect x="150" y="34" width="240" height="78" rx="14" fill="#ffffff"/>
    ${lg ? `<image href="${lg}" xlink:href="${lg}" x="166" y="46" width="208" height="60" preserveAspectRatio="xMidYMid meet"/>` : `<text x="270" y="88" text-anchor="middle" font-family="Arial, sans-serif" font-size="40" font-weight="900" fill="#1e3a8a">ESC</text>`}
    <circle cx="270" cy="245" r="110" fill="#ffffff"/>
    <g clip-path="url(#circulo)">
      ${foto
        ? `<image href="${foto}" xlink:href="${foto}" x="170" y="145" width="200" height="200" preserveAspectRatio="xMidYMid slice"/>`
        : `<rect x="160" y="135" width="220" height="230" fill="url(#foto)"/>
      <circle cx="270" cy="222" r="44" fill="#94a3b8"/>
      <path d="M180 350C188 292 226 272 270 272C314 272 352 292 360 350Z" fill="#94a3b8"/>`}
    </g>
    <circle cx="270" cy="245" r="100" fill="none" stroke="#2563eb" stroke-width="5"/>
    ${lineas.map((l, i) => `<text x="270" y="${yNombre + i * (tam + 4)}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="${tam}" font-weight="800" fill="#0f172a">${esc(l)}</text>`).join("")}
    <text x="270" y="${yNombre + (lineas.length - 1) * (tam + 4) + 42}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="22" font-weight="700" letter-spacing="3" fill="#2563eb">${esc(puesto.toUpperCase())}</text>
    <rect x="150" y="510" width="240" height="240" rx="18" fill="#ffffff" stroke="#e2e8f0" stroke-width="3"/>
    ${qrInner}
    <rect y="${H - 34}" width="${W}" height="34" fill="url(#banda)"/>
    <text x="270" y="${H - 11}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="16" font-weight="700" letter-spacing="4" fill="#ffffff">ESC REPRESENTACIONES</text>
    <text x="270" y="782" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="15" fill="#64748b">Checa tu entrada con este código · ${esc(token.slice(-6))}</text>
  </g>
</svg>`).replace(/id="(banda|foto|tarjeta|circulo)"/g, `id="$1-${u}"`).replace(/url\(#(banda|foto|tarjeta|circulo)\)/g, `url(#$1-${u})`);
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
// Texto que se acomoda solo: se mide con el navegador y se busca el tamano de letra mas grande que quepa.
type Bloque =
  | { t: "titulo"; texto: string }
  | { t: "texto"; texto: string; italica?: boolean; fuerte?: boolean; escala?: number }
  | { t: "vineta"; texto: string }
  | { t: "valor"; titulo: string; texto: string }
  | { t: "espacio"; h: number };

let ctx: CanvasRenderingContext2D | null = null;
function envolver(texto: string, px: number, peso: string, ancho: number, italica = false): string[] {
  ctx ??= document.createElement("canvas").getContext("2d")!;
  ctx.font = `${italica ? "italic " : ""}${peso} ${px}px Arial, Helvetica, sans-serif`;
  const out: string[] = [];
  let cur = "";
  for (const p of texto.split(/\s+/)) {
    const prueba = cur ? `${cur} ${p}` : p;
    if (ctx.measureText(prueba).width > ancho && cur) { out.push(cur); cur = p; } else cur = prueba;
  }
  if (cur) out.push(cur);
  return out;
}

function componer(bloques: Bloque[], x: number, y: number, w: number, h: number, max = 22, color = "#1e293b"): string {
  for (let s = max; s >= 9; s -= 0.25) {
    const lh = s * 1.22;
    let yy = y;
    const out: string[] = [];
    const linea = (txt: string, xx: number, size: number, peso: string, fill: string, ital = false) =>
      out.push(`<text x="${xx}" y="${(yy += size * 1.22).toFixed(1)}" font-family="Arial, Helvetica, sans-serif" font-size="${size.toFixed(2)}" font-weight="${peso}"${ital ? ' font-style="italic"' : ""} fill="${fill}">${esc(txt)}</text>`);
    for (const b of bloques) {
      if (b.t === "espacio") { yy += b.h * s; continue; }
      if (b.t === "titulo") {
        yy += s * 0.35;
        for (const l of envolver(b.texto.toUpperCase(), s * 1.15, "800", w)) linea(l, x, s * 1.15, "800", "#1d4ed8");
        out.push(`<rect x="${x}" y="${(yy + s * 0.28).toFixed(1)}" width="${Math.min(w, s * 4)}" height="${(s * 0.16).toFixed(1)}" rx="1" fill="#93c5fd"/>`);
        yy += s * 0.5;
      } else if (b.t === "texto") {
        const k = b.escala ?? 1;
        for (const l of envolver(b.texto, s * k, b.fuerte ? "700" : "400", w, b.italica)) linea(l, x, s * k, b.fuerte ? "700" : "400", b.fuerte ? "#0f172a" : color, b.italica);
        yy += s * 0.3;
      } else if (b.t === "vineta") {
        const ls = envolver(b.texto, s, "400", w - s * 1.1);
        ls.forEach((l, k) => {
          if (k === 0) out.push(`<circle cx="${x + s * 0.32}" cy="${(yy + lh * 0.72).toFixed(1)}" r="${(s * 0.18).toFixed(1)}" fill="#2563eb"/>`);
          linea(l, x + s * 1.1, s, "400", color);
        });
        yy += s * 0.15;
      } else {
        for (const l of envolver(b.titulo, s, "800", w)) linea(l, x, s, "800", "#0f172a");
        for (const l of envolver(b.texto, s * 0.92, "400", w)) linea(l, x, s * 0.92, "400", color);
        yy += s * 0.35;
      }
    }
    if (yy - y <= h || s <= 9) return out.join("\n");
  }
  return "";
}

/** Marco comun: banda de arriba con el logo y un titulo, y banda de abajo. */
async function marco(titulo: string, cuerpo: string, pie: string): Promise<string> {
  const lg = await logoData();
  const u = uid();
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <defs>
    <linearGradient id="b-${u}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1e3a8a"/><stop offset="1" stop-color="#2563eb"/></linearGradient>
    <clipPath id="t-${u}"><rect width="${W}" height="${H}" rx="30"/></clipPath>
  </defs>
  <g clip-path="url(#t-${u})">
    <rect width="${W}" height="${H}" fill="#ffffff"/>
    <path d="M0 0H${W}V118C400 150 140 100 0 140Z" fill="url(#b-${u})"/>
    <path d="M0 140C140 100 400 150 ${W} 118V128C400 160 140 110 0 150Z" fill="#93c5fd" opacity="0.55"/>
    <rect x="28" y="26" width="150" height="50" rx="10" fill="#ffffff"/>
    ${lg ? `<image href="${lg}" xlink:href="${lg}" x="36" y="31" width="134" height="40" preserveAspectRatio="xMidYMid meet"/>` : ""}
    <text x="${W - 28}" y="60" text-anchor="end" font-family="Arial, Helvetica, sans-serif" font-size="22" font-weight="800" fill="#ffffff">${esc(titulo)}</text>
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
      30, 160, W - 60, H - 34 - 160 - 18,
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
    30, 160, W - 60, H - 34 - 160 - 18,
  );
  return marco("Nuestra esencia", cuerpo, "ESC REPRESENTACIONES");
}

export interface DatosVuelta { emergencia_nombre?: string; emergencia_parentesco?: string; emergencia_telefono?: string; sangre?: string; alergias?: string }
export const EMPRESA = { nombre: "ESC Representaciones", direccion: "Ave. Heroico Colegio Militar No. 5910-C, Chihuahua, Chih., México", telefono: "(614) 424-6200", web: "www.elsauz.com" };

/** Vuelta del gafete personal: datos de la empresa y de la persona (contacto de emergencia). */
export async function vueltaSvg({ nombre, datos }: { nombre: string; datos?: DatosVuelta | null }): Promise<string> {
  const d = datos ?? {};
  const fila = (y: number, etiqueta: string, valor: string | undefined, grande = false) =>
    `<text x="36" y="${y}" font-family="Arial, Helvetica, sans-serif" font-size="15" font-weight="700" letter-spacing="1.5" fill="#64748b">${esc(etiqueta.toUpperCase())}</text>
     <text x="36" y="${y + (grande ? 36 : 30)}" font-family="Arial, Helvetica, sans-serif" font-size="${grande ? 30 : 24}" font-weight="${grande ? 800 : 700}" fill="${valor ? "#0f172a" : "#cbd5e1"}">${esc(valor || "________________")}</text>`;
  const emergencia = `
    <rect x="20" y="168" width="${W - 40}" height="330" rx="20" fill="#fef2f2" stroke="#fecaca" stroke-width="3"/>
    <text x="36" y="206" font-family="Arial, Helvetica, sans-serif" font-size="22" font-weight="800" fill="#b91c1c">EN CASO DE EMERGENCIA AVISAR A</text>
    ${fila(244, "Nombre", d.emergencia_nombre)}
    ${fila(318, "Parentesco", d.emergencia_parentesco)}
    ${fila(392, "Teléfono", d.emergencia_telefono, true)}
    <text x="36" y="476" font-family="Arial, Helvetica, sans-serif" font-size="17" font-weight="700" fill="#7f1d1d">Sangre: ${esc(d.sangre || "___")}</text>
    ${componer([{ t: "texto", texto: `Alergias: ${d.alergias || "ninguna registrada"}` }], 180, 458, W - 220, 30, 17, "#7f1d1d")}`;
  const empresa = componer(
    [
      { t: "texto", texto: "Este gafete es personal e intransferible y debe portarse a la vista dentro de las instalaciones y con clientes.", escala: 1 },
      { t: "texto", texto: "Si lo encuentras, por favor devuélvelo a:", fuerte: true },
      { t: "texto", texto: `${EMPRESA.nombre} · ${EMPRESA.direccion}` },
      { t: "texto", texto: `Tel. ${EMPRESA.telefono} · ${EMPRESA.web}`, fuerte: true },
    ],
    30, 520, W - 60, H - 34 - 520 - 16, 19, "#334155",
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
    .g svg { width: 54mm; height: 86mm; display: block; outline: 0.2mm dashed #cbd5e1; border-radius: 3mm; }
    .vacio { visibility: hidden; }
  </style></head><body>${hojas.join("")}<script>window.onload = () => setTimeout(() => window.print(), 300);</script></body></html>`);
  w.document.close();
}
