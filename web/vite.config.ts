import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const api = process.env.PIQ_API ?? "http://localhost:8620";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: { "/api": api, "/cds-services": api },
  },
  build: { target: "es2022", sourcemap: false },
});
