import type { Metadata } from "next";
import { FondoAzul } from "@/components/marca";
import { PRIVACIDAD as P } from "@/lib/privacidad";

export const metadata: Metadata = {
  title: "Aviso de privacidad | ESC Representaciones",
  description: "Aviso de privacidad integral y política de protección de datos personales de ESC Representaciones.",
};

const H = ({ children }: { children: React.ReactNode }) => <h2 className="mt-6 text-base font-bold text-slate-900">{children}</h2>;

/** Aviso de privacidad integral (publico, sin cuenta). */
export default function AvisoPrivacidad() {
  return (
    <main className="min-h-screen bg-slate-50">
      <section className="relative isolate overflow-hidden px-4 pb-24 pt-8 text-white">
        <FondoAzul />
        <div className="relative mx-auto max-w-3xl">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-esc.png" alt="ESC Representaciones" width={333} height={96} className="h-9 w-auto brightness-0 invert sm:h-10" />
          <p className="mt-8 text-xs font-semibold uppercase tracking-[0.3em] text-sky-200">Protección de datos personales</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">Aviso de privacidad integral</h1>
        </div>
      </section>
      <section className="relative -mt-16 px-4 pb-10">
        <article className="mx-auto max-w-3xl rounded-2xl bg-white p-6 text-sm leading-relaxed text-slate-700 shadow-xl ring-1 ring-slate-200/70 sm:p-10">
          <p>
            En cumplimiento de la Ley Federal de Protección de Datos Personales en Posesión de los Particulares, <b>{P.responsable}</b> (RFC {P.rfc}),
            con domicilio en {P.domicilio}, es responsable del tratamiento de los datos personales que usted nos proporciona, y se compromete a
            resguardarlos con medidas de seguridad administrativas, técnicas y físicas.
          </p>

          <H>1. Datos personales que recabamos</H>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li><b>Quejas y reclamaciones:</b> nombre de la empresa, persona de contacto, teléfono o correo, número de pedido, factura u orden de compra y la descripción de la queja.</li>
            <li><b>Encuesta de satisfacción:</b> nombre y puesto de quien contesta, sus respuestas y comentarios.</li>
            <li><b>Relación comercial:</b> datos de contacto y de facturación de clientes y proveedores.</li>
          </ul>
          <p className="mt-2">No recabamos datos personales sensibles en estos formularios.</p>

          <H>2. Finalidades</H>
          <p className="mt-2">Finalidades necesarias para la relación con usted:</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            <li>Atender, dar seguimiento y responder sus quejas o reclamaciones.</li>
            <li>Evaluar la satisfacción de nuestros clientes y mejorar nuestros productos y servicios, como parte de nuestro Sistema de Gestión de Calidad (ISO 9001).</li>
            <li>Contactarle sobre el seguimiento de su pedido, queja o encuesta.</li>
          </ul>
          <p className="mt-2">No usamos sus datos para publicidad ni los vendemos.</p>

          <H>3. Transferencias</H>
          <p className="mt-2">
            No transferimos sus datos personales a terceros, salvo a las autoridades que los requieran conforme a la ley, o a auditores de certificación
            de calidad cuando sea necesario para la auditoría, quienes están obligados a guardar confidencialidad.
          </p>

          <H>4. Resguardo y conservación</H>
          <p className="mt-2">
            Sus datos se guardan en sistemas con acceso restringido al personal autorizado que los necesita para las finalidades anteriores, y se conservan
            solo el tiempo necesario para cumplirlas y para las obligaciones legales y de calidad que nos aplican.
          </p>

          <H>5. Derechos ARCO y revocación del consentimiento</H>
          <p className="mt-2">
            Usted puede <b>acceder</b> a sus datos, <b>rectificarlos</b>, <b>cancelarlos</b> u <b>oponerse</b> a su tratamiento, así como revocar su
            consentimiento. Para hacerlo, comuníquese con nuestra {P.area} al teléfono <b>{P.telefono}</b> o acuda a nuestro domicilio, indicando su
            nombre, un medio para responderle, qué datos y qué derecho desea ejercer. Le responderemos en los plazos que marca la ley.
          </p>

          <H>6. Cambios a este aviso</H>
          <p className="mt-2">Cualquier cambio a este aviso de privacidad se publicará en esta misma página.</p>

          <p className="mt-8 text-xs text-slate-500">Última actualización: {P.actualizado}. · {P.web}</p>
        </article>
      </section>
    </main>
  );
}
