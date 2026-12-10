"use client";

import { PRIVACIDAD } from "@/lib/privacidad";

/** Aviso de privacidad simplificado + casilla de aceptacion, para formularios que reciben datos de clientes. */
export function AvisoPrivacidadCheck({ acepto, onChange, uso }: { acepto: boolean; onChange: (v: boolean) => void; uso: string }) {
  return (
    <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-600">
      <p className="text-sm font-semibold text-slate-800">🔒 Aviso de privacidad</p>
      <p>
        {PRIVACIDAD.responsable} es responsable del tratamiento de sus datos personales. Los datos que nos proporciona en este formulario se usan
        únicamente para {uso}, se resguardan con medidas de seguridad y no se venden ni se comparten con terceros para otros fines. Puede ejercer sus
        derechos de acceso, rectificación, cancelación y oposición (ARCO) en el teléfono {PRIVACIDAD.telefono} o en nuestro domicilio.
        Consulte el{" "}
        <a href="/aviso-de-privacidad" target="_blank" rel="noreferrer" className="font-semibold text-brand-700 underline">aviso de privacidad integral</a>.
      </p>
      <label className="flex items-start gap-2 pt-1 text-sm text-slate-800">
        <input type="checkbox" checked={acepto} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0" required />
        <span>He leído el aviso de privacidad y acepto el tratamiento de mis datos para este fin. *</span>
      </label>
    </div>
  );
}
