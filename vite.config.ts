import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  // Relative asset paths so the same build works from app:// in the desktop shell.
  base: "./",
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
    // electron-builder writes into release/; watching it crashes Vite (EBUSY).
    watch: {
      ignored: ["**/release/**", "**/dist/**"],
    },
  },
  preview: {
    port: 4173,
    host: true,
  },
});
