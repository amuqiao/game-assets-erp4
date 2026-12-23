// 已发布关卡的同图色差检查（B2-0005 §3，游戏专属脚本，ADR-0038 §1）：只读、只报告（警告），不改关、不删关。
// 用法：node scripts/level-distinct.ts <关卡目录> ——目录里是 `pixel-bus-published-level@2` 的 JSON 文件。
// 低于 `PICTURE_MIN_DELTA_E` 的关逐行列出最近一对与重新出关时会做的合并；退出码恒为 0（警告不拦截），读不了的文件抛错。
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readLevelDistinct } from "../src/server/art/level-distinct.ts";
import { PALETTE, readPublishedLevel } from "../src/shared/index.ts";

const dir = process.argv[2];
if (dir === undefined) throw new Error("usage: level-distinct.ts <levels-dir>");
const palette = PALETTE.map((c) => c.hex);
let flagged = 0;
let total = 0;
for (const name of readdirSync(dir)
  .filter((n) => /^level-[0-9]+\.json$/.test(n))
  .sort()) {
  const read = readPublishedLevel(JSON.parse(readFileSync(join(dir, name), "utf8")), palette);
  if (!read.ok) throw new Error(`${name}: ${JSON.stringify(read.problems)}`);
  total += 1;
  const r = readLevelDistinct(read.level);
  if (r.ok) continue;
  flagged += 1;
  const merges = r.wouldMerge.map((m) => `${m.from}->${m.into}(${m.deltaE.toFixed(1)}, ${m.changedCells}格)`).join(" ");
  console.warn(
    `WARN level ${r.id}: ${r.closest?.pair.join("/")} dE00=${r.closest?.deltaE.toFixed(2)}; re-production merges ${merges}`,
  );
}
console.log(`${flagged}/${total} levels below the same-picture minimum`);
