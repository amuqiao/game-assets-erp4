import { defineConfig } from "vite";

// 珠车 2 试玩器的独立 Vite 根（ADR-0029 §1）：五个 html 入口，一次构建。`pnpm players:build` 会设 root、base 与
// outDir；这里重复写一遍，手动运行 `vite` 与测试构建的是同一份。
export default defineConfig({
  root: import.meta.dirname,
  base: "./",
  server: { host: "127.0.0.1", strictPort: true },
  build: {
    // Phaser 单独约 1.3 MB：默认 500 kB 的提示只是噪音，体积上限由测试把关。
    chunkSizeWarningLimit: 2000,
    rolldownOptions: {
      output: { codeSplitting: { groups: [{ name: "phaser", test: /node_modules[\\/]phaser[\\/]/ }] } },
      input: {
        level: `${import.meta.dirname}/level.html`,
        "level-learn": `${import.meta.dirname}/level-learn.html`,
        "level-workshop": `${import.meta.dirname}/level-workshop.html`,
        "level-preview": `${import.meta.dirname}/level-preview.html`,
        artwork: `${import.meta.dirname}/artwork.html`,
      },
    },
  },
});
