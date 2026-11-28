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
  server:
    command === "serve"
      ? {
          host: "127.0.0.1",
          port: port("ERP4_WEB_PORT"),
          strictPort: true,
          proxy: { "/api": { target: env("ERP4_API_URL") } },
        }
      : {},
}));
