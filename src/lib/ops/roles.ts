import type { Rol } from "@/lib/auth/route-guard";

export const ROL_LABEL: Record<Rol, string> = {
  vendedor: "Vendedor",
  comprador: "Comprador",
  jefe_ventas: "Supervisor de ventas",
  gerente: "Gerente general",
  coordinador_iso: "Coordinador SGI",
  marketplaces: "Marketplaces",
  almacen: "Auxiliar de almacén",
  supervisor_almacen: "Supervisor de almacén y logística",
  supervisor_finanzas: "Supervisor administrativo",
  aux_finanzas: "Auxiliar administrativo",
  ceo: "Director general",
};

/** Almacen: el auxiliar y el supervisor califican lo recibido de los proveedores. */
export const ALMACEN_ROLES: Rol[] = ["almacen", "supervisor_almacen"];

/** Jefes de departamento: crean minutas. */
export const MINUTA_CREATORS: Rol[] = ["jefe_ventas", "gerente", "comprador", "supervisor_almacen", "supervisor_finanzas", "ceo", "coordinador_iso"];

/** Puestos que leen ventas, clientes y bitacora de todos (sin editar). */
export const SALES_READERS: Rol[] = ["jefe_ventas", "gerente", "coordinador_iso", "comprador", "ceo"];
