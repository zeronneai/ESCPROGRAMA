/**
 * Ruta sugerida de reparto (demo de Entrega de material).
 * Sin API de mapas: la distancia es en linea recta con un factor de calles y una velocidad promedio
 * de ciudad. Sirve para ordenar paradas y respetar horarios; con Google Maps se cambia solo `minutos`.
 */
export interface Punto { lat: number; lng: number }
export interface Parada extends Punto {
  id: string;
  /** Minutos desde medianoche: el cliente recibe a partir de / hasta. */
  desde?: number | null;
  hasta?: number | null;
}
export interface ParadaRuta { id: string; llega: number; sale: number; espera: number; tarde: boolean; km: number }
export interface Ruta { paradas: ParadaRuta[]; km: number; regreso: number; tarde: number }

const FACTOR_CALLES = 1.35;
const KMH = 28;
/** Minutos que se tarda en descargar en cada cliente. */
export const MIN_DESCARGA = 12;

export function km(a: Punto, b: Punto): number {
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r;
  const dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h)) * FACTOR_CALLES;
}
export const minutos = (a: Punto, b: Punto) => (km(a, b) / KMH) * 60;

export const aMin = (hhmm: string | null | undefined): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
export const aHora = (min: number) => {
  const m = Math.max(0, Math.round(min));
  return `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

/** Recorre las paradas en ese orden saliendo de la base a la hora `salida`. */
export function recorrer(base: Punto, orden: Parada[], salida: number): Ruta {
  let t = salida;
  let pos: Punto = base;
  let total = 0;
  let tarde = 0;
  const paradas: ParadaRuta[] = [];
  for (const p of orden) {
    const d = km(pos, p);
    total += d;
    t += (d / KMH) * 60;
    const espera = p.desde != null && t < p.desde ? p.desde - t : 0;
    const llega = t + espera;
    const esTarde = p.hasta != null && llega > p.hasta;
    if (esTarde) tarde += 1;
    t = llega + MIN_DESCARGA;
    paradas.push({ id: p.id, llega, sale: t, espera, tarde: esTarde, km: d });
    pos = p;
  }
  const vuelta = orden.length ? km(pos, base) : 0;
  return { paradas, km: total + vuelta, regreso: t + (vuelta / KMH) * 60, tarde };
}

/**
 * Igual que `recorrer`, pero con los tiempos y distancias reales de cada tramo (Google Maps):
 * tramos[i] es el trayecto para llegar a la parada i; el ultimo es el regreso a la base.
 */
export function recorrerTramos(orden: Parada[], tramos: { min: number; km: number }[], salida: number): Ruta {
  let t = salida;
  let total = 0;
  let tarde = 0;
  const paradas: ParadaRuta[] = orden.map((p, i) => {
    const tr = tramos[i] ?? { min: 0, km: 0 };
    total += tr.km;
    t += tr.min;
    const espera = p.desde != null && t < p.desde ? p.desde - t : 0;
    const llega = t + espera;
    const esTarde = p.hasta != null && llega > p.hasta;
    if (esTarde) tarde += 1;
    t = llega + MIN_DESCARGA;
    return { id: p.id, llega, sale: t, espera, tarde: esTarde, km: tr.km };
  });
  const vuelta = tramos[orden.length] ?? { min: 0, km: 0 };
  return { paradas, km: total + (orden.length ? vuelta.km : 0), regreso: t + (orden.length ? vuelta.min : 0), tarde };
}

/** Menor es mejor: primero que nadie llegue tarde, luego el tiempo total (con esperas); en empate, entregar antes. */
const costo = (r: Ruta, salida: number) => r.tarde * 100000 + (r.regreso - salida) + r.paradas.reduce((a, p) => a + (p.llega - salida), 0) * 0.001;

function permutar<T>(xs: T[], fn: (p: T[]) => void) {
  const a = xs.slice();
  const c = new Array(a.length).fill(0);
  fn(a);
  let i = 0;
  while (i < a.length) {
    if (c[i] < i) {
      const k = i % 2 ? c[i] : 0;
      [a[k], a[i]] = [a[i], a[k]];
      fn(a);
      c[i] += 1;
      i = 0;
    } else {
      c[i] = 0;
      i += 1;
    }
  }
}

/** Mejor orden de un camion. Hasta 8 paradas prueba todos los ordenes; con mas, vecino mas cercano + mejoras. */
export function mejorOrden(base: Punto, paradas: Parada[], salida: number): Parada[] {
  if (paradas.length <= 1) return paradas.slice();
  if (paradas.length <= 8) {
    let mejor = paradas.slice();
    let c = Infinity;
    permutar(paradas, (p) => {
      const x = costo(recorrer(base, p, salida), salida);
      if (x < c) {
        c = x;
        mejor = p.slice();
      }
    });
    return mejor;
  }
  // Vecino mas cercano, dando prioridad a quien cierra pronto.
  const faltan = paradas.slice();
  const orden: Parada[] = [];
  let pos: Punto = base;
  let t = salida;
  while (faltan.length) {
    let k = 0;
    let c = Infinity;
    faltan.forEach((p, i) => {
      const llega = t + minutos(pos, p);
      const holgura = p.hasta != null ? p.hasta - llega : 600;
      const x = minutos(pos, p) + Math.max(0, Math.min(holgura, 240)) * 0.35 + (holgura < 0 ? 500 : 0);
      if (x < c) {
        c = x;
        k = i;
      }
    });
    const p = faltan.splice(k, 1)[0];
    t = Math.max(t + minutos(pos, p), p.desde ?? 0) + MIN_DESCARGA;
    orden.push(p);
    pos = p;
  }
  // Mejoras: invertir tramos mientras baje el costo.
  let mejorC = costo(recorrer(base, orden, salida), salida);
  for (let vuelta = 0; vuelta < 4; vuelta++) {
    let hubo = false;
    for (let i = 0; i < orden.length - 1; i++) {
      for (let j = i + 1; j < orden.length; j++) {
        const cand = [...orden.slice(0, i), ...orden.slice(i, j + 1).reverse(), ...orden.slice(j + 1)];
        const x = costo(recorrer(base, cand, salida), salida);
        if (x < mejorC - 0.01) {
          mejorC = x;
          orden.splice(0, orden.length, ...cand);
          hubo = true;
        }
      }
    }
    if (!hubo) break;
  }
  return orden;
}

const rumbo = (base: Punto, p: Punto) => Math.atan2(p.lat - base.lat, (p.lng - base.lng) * Math.cos((base.lat * Math.PI) / 180));

/**
 * Reparte las paradas en 1 o 2 camiones y ordena cada uno.
 * Con 2 camiones corta la ciudad por rumbo desde la base (cada camion atiende una zona) y elige el corte
 * con el que nadie llega tarde y los dos terminan lo antes posible. `fijo` obliga una parada a un camion.
 */
export function armarRutas(base: Punto, paradas: Parada[], camiones: 1 | 2, salida: number, fijo: Record<string, 1 | 2> = {}): { orden: Parada[]; ruta: Ruta }[] {
  const lista = paradas.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  const una = (ps: Parada[]) => {
    const orden = mejorOrden(base, ps, salida);
    return { orden, ruta: recorrer(base, orden, salida) };
  };
  if (camiones === 1) return [una(lista)];
  const libres = lista.filter((p) => !fijo[p.id]).sort((a, b) => rumbo(base, a) - rumbo(base, b));
  const f1 = lista.filter((p) => fijo[p.id] === 1);
  const f2 = lista.filter((p) => fijo[p.id] === 2);
  const n = libres.length;
  const rapido = (ps: Parada[]) => {
    // Estimacion rapida (vecino mas cercano) para comparar cortes.
    const faltan = ps.slice();
    const orden: Parada[] = [];
    let pos: Punto = base;
    while (faltan.length) {
      let k = 0;
      faltan.forEach((p, i) => {
        if (km(pos, p) < km(pos, faltan[k])) k = i;
      });
      pos = faltan[k];
      orden.push(faltan.splice(k, 1)[0]);
    }
    return recorrer(base, orden, salida);
  };
  let mejor: [Parada[], Parada[]] = [[...f1, ...libres.slice(0, Math.ceil(n / 2))], [...f2, ...libres.slice(Math.ceil(n / 2))]];
  let c = Infinity;
  for (let ini = 0; ini < Math.max(1, n); ini++) {
    for (let len = n > 1 && !f1.length && !f2.length ? 1 : 0; len <= (n > 1 && !f1.length && !f2.length ? n - 1 : n); len++) {
      const a: Parada[] = [];
      const b: Parada[] = [];
      for (let i = 0; i < n; i++) (((i - ini + n) % n) < len ? a : b).push(libres[i]);
      const ra = rapido([...f1, ...a]);
      const rb = rapido([...f2, ...b]);
      const x = (ra.tarde + rb.tarde) * 100000 + Math.max(ra.regreso, rb.regreso) - salida + (ra.km + rb.km) * 0.6;
      if (x < c) {
        c = x;
        mejor = [[...f1, ...a], [...f2, ...b]];
      }
    }
  }
  return [una(mejor[0]), una(mejor[1])];
}
