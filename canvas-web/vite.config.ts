// Builds the canvas into dist/ for Cognify's web views (CanvasWebView.swift
// serves it through the cognify-canvas:// scheme). Relative paths, one page.
import react from "@vitejs/plugin-react";
import { cpSync } from "node:fs";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  plugins: [
    react(),
    {
      // Excalidraw loads its fonts from EXCALIDRAW_ASSET_PATH; ship them with
      // the page so the canvas never reaches for a CDN.
      name: "copy-excalidraw-fonts",
      closeBundle() {
        cpSync("node_modules/@excalidraw/excalidraw/dist/prod/fonts", "dist/fonts", { recursive: true });
      },
    },
  ],
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 4000 },
});
