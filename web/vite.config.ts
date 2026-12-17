import path from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// The panel server (src/ui.ts) serves exactly three files from src/ui, under a CSP with
// default-src 'none': no fonts, no extra chunks, no hashed names.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
      // See src/lib/remove-scroll.tsx: the real package injects a <style> tag the CSP refuses.
      "react-remove-scroll": path.resolve(import.meta.dirname, "./src/lib/remove-scroll.tsx"),
    },
  },
  // The panel imports the CLI's labels (src/words.ts) from ../src, so the dev server may read there too.
  server: { fs: { allow: [import.meta.dirname, path.resolve(import.meta.dirname, "../src")] } },
  build: {
    outDir: "../src/ui",
    emptyOutDir: true,
    cssCodeSplit: false,
    assetsInlineLimit: 0,
    modulePreload: false,
    rolldownOptions: {
      output: {
        entryFileNames: "app.js",
        assetFileNames: "app.css",
        codeSplitting: false,
      },
    },
  },
})
