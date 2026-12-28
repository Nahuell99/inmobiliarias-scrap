import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const apiPort = process.env.CASA_API_PORT ?? "8787";

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.CASA_WEB_PORT ?? 5173),
    proxy: { "/api": `http://127.0.0.1:${apiPort}` },
    // La base y los exports cambian con cada nota: no son código.
    watch: { ignored: ["**/data/**"] },
  },
  test: { include: ["tests/**/*.test.ts"] },
});
