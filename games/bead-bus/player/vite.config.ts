import { defineConfig } from "vite";

// Standalone Vite root for the bead-bus players (ADR-0029 §1): three html entries, one build. `pnpm players:build`
// sets root, base and outDir; they are repeated here so `vite` run by hand and the tests build the same thing.
export default defineConfig({
  root: import.meta.dirname,
  base: "./",
  server: { host: "127.0.0.1", strictPort: true },
  build: {
    // Phaser alone is about 1.3 MB: the warning's 500 kB default only adds noise; the size test is the gate.
    chunkSizeWarningLimit: 2000,
    rolldownOptions: {
      output: { codeSplitting: { groups: [{ name: "phaser", test: /node_modules[\\/]phaser[\\/]/ }] } },
      input: {
        level: `${import.meta.dirname}/level.html`,
        "level-preview": `${import.meta.dirname}/level-preview.html`,
        artwork: `${import.meta.dirname}/artwork.html`,
      },
    },
  },
});
