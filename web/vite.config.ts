import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // O build vai para dentro da API: o Go embute os arquivos e serve tudo num binário só.
  build: { outDir: "../api/static", emptyOutDir: true },
  server: {
    port: 5173,
    host: true, // celulares da rede local acessam pelo IP do PC
    proxy: { "/api": "http://127.0.0.1:8080" },
  },
});
