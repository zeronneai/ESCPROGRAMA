"use client";

/**
 * Gafete de ESC (vertical, tamano credencial 54 x 86 mm): logo, foto, nombre, puesto y el QR unico de la
 * persona para el checador. Se arma como SVG (se ve igual en pantalla, al imprimir y al descargar).
 */
export const W = 540;
export const H = 860;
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
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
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

/** Abre una hoja carta con los gafetes (tamano real 54 x 86 mm) lista para imprimir. */
export function imprimirGafetes(svgs: string[]) {
  const w = window.open("", "_blank");
  if (!w) return alert("El navegador bloqueó la ventana para imprimir. Permite las ventanas emergentes de este sitio.");
  w.document.open();
  w.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Gafetes ESC</title><style>
    @page { size: letter; margin: 10mm; }
    body { margin: 0; display: flex; flex-wrap: wrap; gap: 6mm; font-family: Arial, sans-serif; }
    .g { width: 54mm; height: 86mm; page-break-inside: avoid; }
    .g svg { width: 100%; height: 100%; display: block; border: 0.2mm dashed #cbd5e1; border-radius: 3mm; }
  </style></head><body>${svgs.map((s) => `<div class="g">${s}</div>`).join("")}<script>window.onload = () => setTimeout(() => window.print(), 300);</script></body></html>`);
  w.document.close();
}
