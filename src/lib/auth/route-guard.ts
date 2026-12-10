/**
 * Decision pura de acceso por ruta (se usa en el middleware y se prueba aparte).
 */
import { CATALOGO_VISIBLE } from "@/lib/marca";
export type Rol = "vendedor" | "comprador" | "jefe_ventas" | "gerente" | "coordinador_iso" | "marketplaces" | "almacen" | "supervisor_almacen" | "supervisor_finanzas" | "aux_finanzas" | "ceo";

export interface GuardProfile {
  activo: boolean;
  must_change_password: boolean;
  rol: Rol;
}

export type GuardDecision =
  | { type: "next" }
  | { type: "redirect"; to: string; signOut?: boolean }
  | { type: "deny"; status: 401 | 403; error: string };

export const CHANGE_PASSWORD_PATH = "/cambiar-password";
export const LOGIN_PATH = "/login";

export function homeFor(_rol: Rol): string {
  // Todos los puestos entran a su tablero de inicio.
  void _rol;
  return "/inicio";
}

const isApi = (p: string) => p === "/api" || p.startsWith("/api/");

export function decideRoute(input: {
  pathname: string;
  hasUser: boolean;
  profile: GuardProfile | null;
}): GuardDecision {
  const { pathname, hasUser, profile } = input;

  // El cron y la entrada de leads del sitio web se autentican con su propio secreto.
  if (pathname.startsWith("/api/cron/") || pathname === "/api/leads/entrada") return { type: "next" };
  // Encuesta de satisfaccion: el cliente la abre con su link, sin cuenta.
  if (pathname.startsWith("/encuesta/")) return { type: "next" };
  // Pantalla de metas para las teles: se abre con su link secreto, sin cuenta.
  if (pathname.startsWith("/pantalla/")) return { type: "next" };
  // Catalogo: se le manda al cliente por WhatsApp o correo, se abre sin cuenta.
  if (pathname === "/catalogo" || pathname === "/catalogo-esc-2026.pdf") {
    // Oculto mientras se termina (CATALOGO_VISIBLE): la liga no abre.
    if (!CATALOGO_VISIBLE) return { type: "redirect", to: hasUser ? "/inicio" : LOGIN_PATH };
    return { type: "next" };
  }
  // Link de quejas: el cliente manda su queja sin cuenta (va en tarjetas y firmas de correo).
  if (pathname === "/quejas") return { type: "next" };
  if (pathname === "/aviso-de-privacidad") return { type: "next" };
  // Cerrar sesion siempre se puede, aunque la sesion ya haya vencido: regresa al inicio de sesion.
  if (pathname === "/api/auth/logout") return { type: "next" };

  if (!hasUser) {
    if (pathname === LOGIN_PATH) return { type: "next" };
    if (isApi(pathname)) return { type: "deny", status: 401, error: "no_autenticado" };
    return { type: "redirect", to: LOGIN_PATH };
  }

  if (!profile || !profile.activo) {
    if (pathname === LOGIN_PATH) return { type: "next" };
    if (isApi(pathname)) return { type: "deny", status: 403, error: "usuario_inactivo" };
    return { type: "redirect", to: `${LOGIN_PATH}?error=inactivo`, signOut: true };
  }

  if (profile.must_change_password) {
    if (pathname === CHANGE_PASSWORD_PATH || pathname === "/api/auth/logout") {
      return { type: "next" };
    }
    if (isApi(pathname)) {
      return { type: "deny", status: 403, error: "debe_cambiar_contrasena" };
    }
    return { type: "redirect", to: CHANGE_PASSWORD_PATH };
  }

  if (pathname === LOGIN_PATH || pathname === CHANGE_PASSWORD_PATH || pathname === "/") {
    return { type: "redirect", to: homeFor(profile.rol) };
  }

  // La gerente ve todo el portal en solo lectura (menos los demos y el asistente de compras).
  const gerenteVe = profile.rol === "gerente" && !pathname.startsWith("/comprador/demo-") && !pathname.startsWith("/comprador/planeacion/asistente") && !pathname.startsWith("/comprador/gafetes");
  if (pathname.startsWith("/comprador") && profile.rol !== "comprador" && !gerenteVe) {
    return isApi(pathname)
      ? { type: "deny", status: 403, error: "sin_permiso" }
      : { type: "redirect", to: homeFor(profile.rol) };
  }
  // La jefa de ventas tambien lleva su propia bitacora (prospeccion y ventas diarias).
  const bitacoraJefa = profile.rol === "jefe_ventas" && (pathname === "/vendedor/bitacora" || pathname.startsWith("/vendedor/bitacora/") || pathname === "/vendedor/recepcion-facturas" || pathname === "/vendedor/conciliaciones");
  if (pathname.startsWith("/vendedor") && profile.rol !== "vendedor" && !bitacoraJefa) {
    return { type: "redirect", to: homeFor(profile.rol) };
  }
  const under = (p: string) => pathname === p || pathname.startsWith(`${p}/`);
  // Resumen de ventas: jefa de ventas, gerente, coordinador ISO y comprador (solo lectura salvo la jefa).
  if (under("/ventas") && !["jefe_ventas", "gerente", "coordinador_iso", "comprador", "ceo"].includes(profile.rol)) {
    return { type: "redirect", to: homeFor(profile.rol) };
  }
  // Quejas y acciones correctivas: todos menos Marketplaces.
  // (El analisis de riesgo si lo hacen almacen y finanzas: cada jefe de area el de su proceso.)
  const riesgo = under("/calidad/riesgos") && profile.rol !== "marketplaces";
  if (!riesgo && under("/calidad") && ["marketplaces", "almacen", "supervisor_almacen", "supervisor_finanzas"].includes(profile.rol)) {
    return { type: "redirect", to: homeFor(profile.rol) };
  }
  // Pedidos Pegatron: la jefa de ventas los sube; comprador, gerente y CEO los ven.
  if (under("/pedidos-pegatron") && !["jefe_ventas", "comprador", "gerente", "ceo"].includes(profile.rol)) {
    return { type: "redirect", to: homeFor(profile.rol) };
  }
  // Cotizaciones (solo lectura, sin datos del comprador): la gerente.
  if (under("/cotizaciones") && profile.rol !== "gerente") {
    return { type: "redirect", to: homeFor(profile.rol) };
  }
  // Recepcion de facturas fisicas: finanzas las recibe; la jefa de ventas lo consulta.
  // La gerente y el CEO ven (e identifican) las conciliaciones.
  if (under("/finanzas") && !["aux_finanzas", "supervisor_finanzas", "jefe_ventas"].includes(profile.rol) && !((under("/finanzas/conciliaciones") || under("/finanzas/recepcion")) && ["gerente", "ceo"].includes(profile.rol)) && !((under("/finanzas/conciliaciones") || under("/finanzas/recepcion")) && profile.rol === "comprador")) {
    return { type: "redirect", to: homeFor(profile.rol) };
  }
  // Metas de venta en vivo: ventas, gerente y CEO.
  if (under("/metas") && !["vendedor", "jefe_ventas", "gerente", "ceo", "comprador"].includes(profile.rol)) {
    return { type: "redirect", to: homeFor(profile.rol) };
  }
  // Captura manual de ventas para metas sin usuario: jefa y el vendedor que ella elija (lo revisa la pagina).
  if (under("/captura-ventas") && !["vendedor", "jefe_ventas", "marketplaces"].includes(profile.rol)) {
    return { type: "redirect", to: homeFor(profile.rol) };
  }
  // Periodo de las metas: jefa, comprador y marketplaces.
  if (under("/periodo-metas") && !["jefe_ventas", "comprador", "marketplaces", "gerente"].includes(profile.rol)) {
    return { type: "redirect", to: homeFor(profile.rol) };
  }
  // Bitacora de incidencias: el supervisor de almacen la llena; ventas, gerencia, ISO y compras la consultan.
  if (under("/incidencias") && !["supervisor_almacen", "jefe_ventas", "gerente", "ceo", "coordinador_iso", "comprador"].includes(profile.rol)) {
    return { type: "redirect", to: homeFor(profile.rol) };
  }
  // Vacaciones y permisos: todos piden; administra la gerente (y el CEO).
  if (under("/rrhh/gerencia") && !["gerente", "ceo"].includes(profile.rol)) {
    return { type: "redirect", to: "/rrhh" };
  }
  // Pedidos al comprador: ventas, gerente y CEO.
  if (under("/pedidos-compras") && !["vendedor", "jefe_ventas", "gerente", "ceo"].includes(profile.rol)) {
    return { type: "redirect", to: homeFor(profile.rol) };
  }
  // Pagos a proveedores extranjeros: comprador y CEO.
  if (under("/pagos") && profile.rol !== "comprador" && profile.rol !== "ceo" && profile.rol !== "gerente") {
    return { type: "redirect", to: homeFor(profile.rol) };
  }
  if (pathname.startsWith("/api/admin") && profile.rol !== "comprador") {
    return { type: "deny", status: 403, error: "sin_permiso" };
  }
  return { type: "next" };
}
