import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/components/AuthProvider";
import { Nav } from "@/components/Nav";
import { AppHeader } from "@/components/AppHeader";
import { OfflineCounter } from "@/components/OfflineCounter";
import { APP_NAME, APP_SHORT_NAME } from "@/lib/config";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s · ${APP_SHORT_NAME}` },
  description: "Voice billing and inventory for a two-wheeler spare parts shop",
  applicationName: APP_NAME,
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg", apple: "/icon.svg" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#047857",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} h-full antialiased`}>
      <body className="min-h-dvh bg-slate-50 font-sans text-slate-900 print:bg-white">
        <AuthProvider>
          <AppHeader />
          <main className="pb-28 md:pb-8 lg:pl-(--sidebar-width) print:p-0">
            <div className="mx-auto max-w-xl md:max-w-6xl print:max-w-none">{children}</div>
          </main>
          <Nav />
          <OfflineCounter />
        </AuthProvider>
      </body>
    </html>
  );
}
