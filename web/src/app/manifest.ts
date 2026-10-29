import type { MetadataRoute } from "next";

// Permite "Adicionar à tela inicial": o Comandix abre em tela cheia, como um app nativo.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Comandix",
    short_name: "Comandix",
    description: "Comandas digitais para bares e restaurantes",
    start_url: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#000000",
    theme_color: "#000000",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
