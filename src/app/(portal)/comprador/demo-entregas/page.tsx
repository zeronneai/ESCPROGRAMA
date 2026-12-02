import { EntregasDemo } from "@/components/entregas/demo";
import { PageHeader } from "@/components/ui";
import { requireRoles } from "@/lib/auth/sales";

/** Demostracion de Entrega de material (solo comprador): vendedor sube factura con tipo de entrega y almacen arma la ruta. Sin tocar la base. */
export default async function DemoEntregas() {
  await requireRoles(["comprador"]);
  return (
    <div className="space-y-4">
      <PageHeader title="Demo: Entrega de material" subtitle="El vendedor sube la factura y elige cómo se entrega; almacén la ve al momento, arma la ruta en el mapa y avisa cuando sale a reparto." />
      <EntregasDemo />
    </div>
  );
}
