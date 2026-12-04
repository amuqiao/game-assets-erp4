// 真实模型的本机检查（ADR-0019 §16；不进 vitest 与 verify）：`pnpm --filter @erp4/mod-images clip:check <模型根目录>`。
// 用确定的合成像素画（灰底上的红色圆、蓝色方块）跑一次匹配，核对名次与概率之和；退出码 0 通过、1 不通过、2 用法错误。
import { isAbsolute } from "node:path";
import { encodePng } from "@erp4/sdk/png";
import { matchImage } from "../application/match.ts";
import { createClipMatcher } from "../infrastructure/clip-matcher.ts";

const [root] = process.argv.slice(2);
if (root === undefined || !isAbsolute(root)) {
  console.error("用法：pnpm --filter @erp4/mod-images clip:check <模型根目录（绝对路径）>");
  process.exit(2);
}

/** 24×24 像素画：白底上一个红色圆或蓝色方块。 */
function sprite(shape: "circle" | "square"): string {
  const side = 24;
  const data = new Uint8Array(side * side * 4).fill(255);
  for (let y = 0; y < side; y += 1)
    for (let x = 0; x < side; x += 1) {
      const inside =
        shape === "circle" ? (x - 11.5) ** 2 + (y - 11.5) ** 2 <= 81 : x >= 4 && x < 20 && y >= 4 && y < 20;
      if (!inside) continue;
      const at = (y * side + x) * 4;
      data.set(shape === "circle" ? [220, 30, 30, 255] : [30, 60, 220, 255], at);
    }
  return Buffer.from(encodePng({ width: side, height: side, data })).toString("base64");
}

const matcher = createClipMatcher({ root });
const labels = ["pixel art of a red circle", "pixel art of a blue square"];
let ok = true;
for (const [shape, expected] of [
  ["circle", 0],
  ["square", 1],
] as const) {
  const started = Date.now();
  const { model, probabilities } = await matchImage(matcher, { image: sprite(shape), labels });
  const top = probabilities.indexOf(Math.max(...probabilities));
  const sum = probabilities.reduce((a, b) => a + b, 0);
  const pass = top === expected && Math.abs(sum - 1) < 1e-4;
  ok &&= pass;
  console.log(
    `${pass ? "通过" : "不通过"} ${shape}：${probabilities.map((p) => p.toFixed(3)).join(" / ")}（${model}，${Date.now() - started} ms）`,
  );
}
process.exit(ok ? 0 : 1);
