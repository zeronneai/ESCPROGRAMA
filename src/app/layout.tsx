import type { Metadata, Viewport } from "next";
import "./globals.css";
import { FeedbackGlobal } from "@/components/feedback-global";
import { RegistrarApp } from "@/components/instalar-app";

export const metadata: Metadata = {
  title: "ESC One | ESC Representaciones",
  robots: { index: false, follow: false },
  applicationName: "ESC One",
  appleWebApp: { capable: true, title: "ESC One", statusBarStyle: "default" },
  icons: { icon: "/icon-192.png", apple: "/apple-touch-icon.png" },
};

export const viewport: Viewport = { themeColor: "#1f52c7" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es-MX">
      <body>
        {children}
        <FeedbackGlobal />
        <RegistrarApp />
      </body>
    </html>
  );
}
