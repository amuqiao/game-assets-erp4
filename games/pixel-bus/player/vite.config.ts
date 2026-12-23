import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { isMotionTemplate, motionTemplates, tunedHashes } from "../src/shared/motion/manifest.ts";

const clock = readFileSync(new URL("../src/shared/motion/cat-v1.ts", import.meta.url));
const adapter = readFileSync(new URL("../src/shared/motion/tuned-v2.ts", import.meta.url));
// 校验实际进入构建的独立模板。禁止同一身份下替换或引入未锁定的共享画法。
for (const [template, { file, sha }] of Object.entries(motionTemplates)) {
  const source = readFileSync(new URL(`../src/shared/motion/${file}`, import.meta.url));
  if (createHash("sha256").update(source).digest("hex") !== sha)
    throw new Error(`${template}@1 source changed: publish a new template version`);
  const digest = createHash("sha256").update(clock);
  if (template !== "cat_pixel") digest.update(source);
  if (!isMotionTemplate(template) || digest.update(adapter).digest("hex") !== tunedHashes[template])
    throw new Error(`${template}@2 source changed: publish a new template version`);
}

// Pixel Bus 试玩器的独立 Vite 根（ADR-0029 §1）：根目录下每个 html 是一个入口，一次构建（增删试玩器只改 `module.ts` 的
// 声明与 html，入口与声明一致由 declarations / player-size 测试核对）。`pnpm players:build` 会设 root、base 与
// outDir；这里重复写一遍，手动运行 `vite` 与测试构建的是同一份。
const input = Object.fromEntries(
  readdirSync(import.meta.dirname)
    .filter((name) => name.endsWith(".html"))
    .map((name) => [name.slice(0, -".html".length), `${import.meta.dirname}/${name}`]),
);

export default defineConfig({
  root: import.meta.dirname,
  base: "./",
  server: { host: "127.0.0.1", strictPort: true },
  build: {
    // Phaser 单独约 1.3 MB：默认 500 kB 的提示只是噪音，体积上限由测试把关。
    chunkSizeWarningLimit: 2000,
    rolldownOptions: {
      output: { codeSplitting: { groups: [{ name: "phaser", test: /node_modules[\\/]phaser[\\/]/ }] } },
      input,
    },
  },
});
