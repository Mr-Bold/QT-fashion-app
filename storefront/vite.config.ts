import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  envDir: fileURLToPath(new URL("../frontend", import.meta.url)),
  plugins: [react()],
  build: {
    target: "safari15.6",
  },
  server: {
    port: 5174,
    strictPort: true,
  },
});
