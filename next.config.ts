import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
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
