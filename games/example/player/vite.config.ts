import { defineConfig } from "vite";

// Standalone Vite root for the example player; the workbench embeds its build in a sandboxed iframe (ADR-0029).
export default defineConfig({
  root: import.meta.dirname,
  server: { host: "127.0.0.1", strictPort: true },
});
