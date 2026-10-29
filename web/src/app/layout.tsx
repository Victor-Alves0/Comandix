import type { Metadata, Viewport } from "next";
import { Montserrat, Roboto } from "next/font/google";
import { AuthProvider } from "@/lib/auth";
import "./globals.css";

// Montserrat é a alternativa livre mais próxima da Gotham usada pela FIAP.
const montserrat = Montserrat({
  variable: "--font-montserrat",
  subsets: ["latin"],
  weight: ["300", "500", "700", "800"],
});

const roboto = Roboto({
  variable: "--font-roboto",
  subsets: ["latin"],
  weight: ["300", "400", "500", "700"],
});

export const metadata: Metadata = {
  title: "Comandix",
  description: "Comandas digitais para bares e restaurantes",
  appleWebApp: { capable: true, title: "Comandix", statusBarStyle: "black-translucent" },
  icons: { apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  themeColor: "#000000",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" className={`${montserrat.variable} ${roboto.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col bg-ink text-white">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
