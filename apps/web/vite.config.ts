import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const port = (name: string): number => {
  const value = process.env[name];
  if (value === undefined || !/^\d+$/.test(value)) throw new Error(`${name} must be a port number (see .env.example)`);
  return Number(value);
};

// Dev server listens on localhost only (ADR-0039); the port comes from .env (`./run.sh up` runs it under PM2).
export default defineConfig(({ command }) => ({
  plugins: [react()],
  server: command === "serve" ? { host: "127.0.0.1", port: port("ERP4_WEB_PORT"), strictPort: true } : {},
}));
