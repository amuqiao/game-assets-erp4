import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const env = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value === "") throw new Error(`${name} is not set (see .env.example)`);
  return value;
};

const port = (name: string): number => {
  const value = env(name);
  if (!/^\d+$/.test(value)) throw new Error(`${name} must be a port number (see .env.example)`);
  return Number(value);
};

// Dev server listens on localhost only (ADR-0039); the port comes from .env (`./run.sh up` runs it under PM2). `/api`
// is proxied to the api, so the workbench calls it on its own origin.
export default defineConfig(({ command }) => ({
  plugins: [react()],
  // The Playwright layout server sets its own cache dir: Vite keeps its process lock and dependency cache there, so it
  // runs beside the PM2 dev server instead of refusing to start (or sharing its cache).
  cacheDir: process.env.ERP4_VITE_CACHE_DIR ?? "node_modules/.vite",
  server:
    command === "serve"
      ? {
          host: "127.0.0.1",
          port: port("ERP4_WEB_PORT"),
          strictPort: true,
          proxy: { "/api": { target: env("ERP4_API_URL") }, "/players": { target: env("ERP4_API_URL") } },
        }
      : {},
}));
