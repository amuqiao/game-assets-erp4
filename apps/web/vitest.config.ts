import react from "@vitejs/plugin-react";
import { defineProject } from "vitest/config";
import { testWorkers } from "../../tooling/test-workers.ts";

// The `web` test layer (ADR-0037): components and pages in jsdom with Testing Library; the API is mocked with msw.
export default defineProject({
  plugins: [react()],
  test: {
    name: "web",
    // Same as the root config: projects sharing a run must agree on it.
    maxWorkers: testWorkers(),
    root: import.meta.dirname,
    include: ["test/**/*.test.{ts,tsx}"],
    environment: "jsdom",
    setupFiles: ["test/setup.ts"],
    // @react-querybuilder/antd imports antd's ES build by a deep path whose own imports omit file extensions, which
    // Node's ESM loader refuses; letting Vite transform the adapter resolves them (ADR-0004 §M1 验证结论).
    server: { deps: { inline: ["@react-querybuilder/antd"] } },
  },
});
