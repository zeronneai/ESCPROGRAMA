import type { MetadataRoute } from "next";

/** App instalable (Android, iPhone y computadora). Abre el portal y cada quien entra a su seccion. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "ESC One · ESC Representaciones",
    short_name: "ESC One",
    description: "Portal interno de ESC Representaciones",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: "#1f52c7",
    lang: "es-MX",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
