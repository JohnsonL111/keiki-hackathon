import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    // The dashboard talks to the backend through this proxy in development.
    proxy: { "/api": process.env.BACKEND_URL ?? "http://localhost:8787" },
  },
});
