import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

// Realtor dashboard + super-admin, served at /app/. The widget is built by vite.widget.config.ts.
export default defineConfig({
  root: resolve(__dirname, "apps/dashboard"),
  base: "/app/",
  publicDir: false,
  plugins: [react()],
  build: { outDir: resolve(__dirname, "dist/app"), emptyOutDir: true },
  css: { postcss: resolve(__dirname, "postcss.config.cjs") },
});
