import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fieldInstallManifest } from "./scripts/field-install-manifest.mjs";

export default defineConfig({
  build: {
    outDir: "dist/client",
  },
  optimizeDeps: {
    include: ["react", "react-dom/client"],
  },
  server: {
    host: "0.0.0.0",
    allowedHosts: ["terminal.local"],
    warmup: {
      clientFiles: ["./src/main.jsx"],
    },
  },
  plugins: [react(), fieldInstallManifest()],
});
