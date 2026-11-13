// Builds Cognify's web pages into dist/ for the app's web views, served
// through the cognify-canvas:// scheme (CanvasWebView.swift serves every
// file in dist). Relative paths, two pages:
//   index.html      the canvas (Excalidraw), CanvasWebView.swift
//   mathfield.html  the maths answer field (MathLive), MathAnswerField.swift
import react from "@vitejs/plugin-react";
import { cpSync } from "node:fs";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  plugins: [
    react(),
    {
      // Excalidraw loads its fonts from EXCALIDRAW_ASSET_PATH, and MathLive
      // its sounds from MathfieldElement.soundsDirectory (src/mathfield/main.ts):
      // ship both with the pages so nothing ever reaches for a CDN.
      // (MathLive's fonts need no copy: its CSS declares them, and Vite bundles them.)
      name: "copy-runtime-assets",
      closeBundle() {
        cpSync("node_modules/@excalidraw/excalidraw/dist/prod/fonts", "dist/fonts", { recursive: true });
        cpSync("node_modules/mathlive/sounds", "dist/mathlive/sounds", { recursive: true });
      },
    },
  ],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    chunkSizeWarningLimit: 4000,
    rolldownOptions: {
      input: { index: "index.html", mathfield: "mathfield.html" },
    },
  },
});
