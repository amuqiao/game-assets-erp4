import react from "@vitejs/plugin-react";
import { defineProject } from "vitest/config";

// The `web` test layer (ADR-0037): components and pages in jsdom with Testing Library; the API is mocked with msw.
export default defineProject({
  plugins: [react()],
  test: {
    name: "web",
    // Same as the root config: projects sharing a run must agree on it.
    maxWorkers: "50%",
    root: import.meta.dirname,
    include: ["test/**/*.test.{ts,tsx}"],
    environment: "jsdom",
    setupFiles: ["test/setup.ts"],
  },
});
