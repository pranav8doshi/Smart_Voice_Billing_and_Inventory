import type { NextConfig } from "next";

const backend = process.env.NEXT_PUBLIC_SUPABASE_URL ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin : "";
const development = process.env.NODE_ENV === "development";
// Static Next.js shells use inline bootstrap code. Restrict external scripts,
// connections and embedded documents without breaking offline file previews.
const policy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'" + (development ? " 'unsafe-eval'" : ""),
  "script-src-attr 'none'",
  "style-src 'self' 'unsafe-inline'",
  `connect-src 'self' blob: ${backend} ${backend.replace(/^http/, "ws")}` + (development ? " ws: wss:" : ""),
  `img-src 'self' blob: data: ${backend}`,
  `frame-src 'self' blob: ${backend}`,
  "worker-src 'self' blob:",
  "font-src 'self' data:",
  "media-src 'self' blob: " + backend,
  "object-src 'none'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'",
].join("; ");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Permissions-Policy", value: `camera=(${process.env.NEXT_PUBLIC_STOCK_SCANNING==="true"?"self":""}), microphone=(self), geolocation=(), payment=()` },
        { key: "Content-Security-Policy", value: policy },
        { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
      ] },
      { source: "/api/:path*", headers: [{ key: "Cache-Control", value: "private, no-store" }] },
    ];
  },
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    ...(process.platform === "win32" && process.versions.node.startsWith("22.")
      ? { turbopackPluginRuntimeStrategy: "workerThreads" as const } : {}),
    // The app is login-gated and loads per-user data in the browser (AuthProvider renders nothing until the
    // session is known), so pages can't have an instant static shell by design. Only validate segments that
    // explicitly opt in with `export const instant = true`; otherwise every page shows a "dropped from rendering" notice.
    instantInsights: { validationLevel: "manual-warning" },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
