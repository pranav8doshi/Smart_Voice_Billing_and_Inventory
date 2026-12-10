import type { Metadata, Viewport } from "next";
import "./globals.css";
import { AuthProvider } from "@/components/AuthProvider";
import { Nav } from "@/components/Nav";
import { AppHeader } from "@/components/AppHeader";

export const metadata: Metadata = {
  title: "Shop Billing",
  description: "Voice billing and inventory for a two-wheeler spare parts shop",
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#047857",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-dvh bg-slate-50 text-slate-900 print:bg-white">
        <AuthProvider>
          <AppHeader />
          <main className="mx-auto max-w-xl pb-24 print:max-w-none print:pb-0">{children}</main>
          <Nav />
        </AuthProvider>
      </body>
    </html>
  );
}
