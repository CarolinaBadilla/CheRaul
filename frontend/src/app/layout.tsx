import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Che, Raúl · Vaca Muerta Ops",
  description:
    "Pase de turno por pozo. Un turno termina. La operación continúa.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  themeColor: "#071E18",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" className="dark">
      <body className="min-h-screen bg-[#071E18] text-base text-[#F5F3EA] selection:bg-[#A3F700]/30 selection:text-[#A3F700]">
        {children}
      </body>
    </html>
  );
}
