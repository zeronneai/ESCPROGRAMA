/** Puestos oficiales de ESC (los mismos que valida la base: puestos_oficiales()). */
export const PUESTOS_OFICIALES = [
  "Director General",
  "Gerente General",
  "Comprador",
  "Coordinador SGI",
  "Supervisor de Almacén y Logística",
  "Auxiliar de Almacén",
  "Chofer Repartidor",
  "Supervisor de Ventas",
  "Asesor de Ventas Telemarketing",
  "Ventas Comercial",
  "Supervisor Administrativo",
  "Auxiliar Administrativo",
  "Marketplaces",
] as const;

/** Lo que el supervisor de almacen puede elegir para su gente. */
export const PUESTOS_ALMACEN = ["Auxiliar de Almacén", "Chofer Repartidor"] as const;

export interface NodoOrg { puesto: string; hijos?: NodoOrg[] }

/** Organigrama de ESC. */
export const ORGANIGRAMA: NodoOrg = {
  puesto: "Director General",
  hijos: [
    {
      puesto: "Gerente General",
      hijos: [
        { puesto: "Comprador" },
        { puesto: "Coordinador SGI" },
        { puesto: "Supervisor de Almacén y Logística", hijos: [{ puesto: "Auxiliar de Almacén" }, { puesto: "Chofer Repartidor" }] },
        { puesto: "Supervisor de Ventas", hijos: [{ puesto: "Asesor de Ventas Telemarketing" }, { puesto: "Ventas Comercial" }] },
        { puesto: "Supervisor Administrativo", hijos: [{ puesto: "Auxiliar Administrativo" }] },
      ],
    },
  ],
};
