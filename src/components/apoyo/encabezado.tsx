import Link from "next/link";

const TABS = [
  { k: "", label: "Sus facturas" },
  { k: "factura", label: "⬆ Subir factura" },
  { k: "pagos", label: "💰 Identificar pagos" },
  { k: "entregar", label: "📄 Entregar a finanzas" },
] as const;

/** Encabezado de la bitacora que lleva alguien mas (ej. Bitacora Jose Ortiz): solo estas cuatro pantallas. */
export function EncabezadoApoyo({ id, nombre, activo, texto }: { id: string; nombre: string; activo: (typeof TABS)[number]["k"]; texto: string }) {
  return (
    <div className="space-y-3 rounded-2xl border-2 border-violet-400 bg-violet-50 p-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-violet-700">Estás trabajando a nombre de otro vendedor</p>
        <h1 className="text-xl font-bold text-slate-900">Bitácora {nombre}</h1>
        <p className="text-sm text-slate-700">{texto}</p>
      </div>
      <nav className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <Link key={t.k} href={`/apoyo/${id}${t.k ? `/${t.k}` : ""}`} className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${activo === t.k ? "border-violet-700 bg-violet-700 text-white" : "border-violet-300 bg-white text-violet-900 hover:bg-violet-100"}`}>
            {t.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
