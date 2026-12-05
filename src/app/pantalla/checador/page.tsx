import type { Metadata } from "next";
import { KioscoChecador } from "@/components/checador/kiosco";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Checador | ESC", robots: { index: false, follow: false } };

/** Checador publico (como la pantalla de metas): con el gafete (QR) o con el rostro. */
export default function PaginaChecador() {
  return <KioscoChecador />;
}
