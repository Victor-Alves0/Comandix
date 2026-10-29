import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // O navegador só fala com o Next; /api/* é repassado ao backend Go.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${process.env.API_URL ?? "http://localhost:8080"}/api/:path*` }];
  },
  // Em dev, deixa celulares da rede local (Wi-Fi/Tailscale) abrirem o app pelo IP do PC.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "100.*.*.*"],
  cacheComponents: true,
  partialPrefetching: true,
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
