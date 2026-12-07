import { defineConfig } from "vite";

/** Two outputs: the tiny embed loader (dist/widget.js, IIFE) and the iframe app (dist/widget/frame.js + frame.css). */
const target = process.env.WIDGET_PART ?? "frame";
export default defineConfig({
  esbuild: { jsx: "automatic", jsxImportSource: "preact" },
  publicDir: false,
  build: target === "loader"
    ? { outDir: "dist", emptyOutDir: false, target: "es2019", minify: true, lib: { entry: "apps/widget/loader.ts", name: "UtilmoRealtorLoader", formats: ["iife"], fileName: () => "widget.js" } }
    : { outDir: "dist/widget", emptyOutDir: true, target: "es2020", minify: true, cssCodeSplit: false,
        lib: { entry: "apps/widget/frame/main.tsx", formats: ["es"], fileName: () => "frame.js", cssFileName: "frame" },
        rollupOptions: { output: { inlineDynamicImports: true } } },
});
