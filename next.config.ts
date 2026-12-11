import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Every page here reads live data per request, so we use classic dynamic rendering
  // (route-level `dynamic = "force-dynamic"`) instead of Cache Components.
  cacheComponents: false,
  // Self-hosting (Docker): BUILD_STANDALONE=1 emits a small self-contained server in .next/standalone.
  // Left off by default so Vercel and local builds are unchanged.
  output: process.env.BUILD_STANDALONE === "1" ? "standalone" : undefined,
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
