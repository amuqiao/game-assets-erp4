// 结算核心改前 / 改后的 CPU 交替对比（RS-11 §7）：两份游戏目录（改前副本与当前代码）对同一批画作轮流各跑一次默认配置
// 的单候选（每次一个新进程，互不共享 JIT 与缓存；轮次间交换先后，抵消机器负载的漂移），记录 CPU 秒与出关原件哈希。
// 标准输出逐次一行 JSON，最后一行是按画作的最小 CPU 秒、改后 / 改前比与哈希是否一致。
//   node ab-core.mjs --before <改前 games/bead-bus2 目录> --after <改后目录> [--rounds 3] <画作文件名…>
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const args = process.argv.slice(2);
const take = (flag, fallback) => {
  const i = args.indexOf(flag);
  if (i < 0) {
    if (fallback === undefined) throw new Error(`missing ${flag}`);
    return fallback;
  }
  const [value] = args.splice(i, 2).slice(1);
  if (value === undefined) throw new Error(`${flag} needs a value`);
  return value;
};
const dirs = { before: resolve(take("--before")), after: resolve(take("--after")) };
const rounds = Number(take("--rounds", "3"));
if (!Number.isSafeInteger(rounds) || rounds < 1) throw new Error("--rounds must be a positive integer");
if (args.length === 0) throw new Error("no artworks");
const script = "docs/research/assets/level-pipeline-cost/scripts/profile-candidate.ts";

const runs = [];
for (let round = 0; round < rounds; round++) {
  for (const artwork of args) {
    const order = round % 2 === 0 ? ["before", "after"] : ["after", "before"];
    for (const side of order) {
      const out = execFileSync("node", [resolve(dirs[side], script), artwork], { encoding: "utf8" });
      const row = { side, round, ...JSON.parse(out.trim().split("\n").at(-1)) };
      runs.push(row);
      console.log(JSON.stringify(row));
    }
  }
}
const summary = args.map((artwork) => {
  const of = (side) => runs.filter((r) => r.artwork === artwork && r.side === side);
  const min = (side) => Math.min(...of(side).map((r) => r.cpu_s));
  const hashes = new Set(runs.filter((r) => r.artwork === artwork).map((r) => r.content_sha256));
  return {
    artwork,
    before_cpu_s: min("before"),
    after_cpu_s: min("after"),
    ratio: Math.round((min("after") / min("before")) * 1000) / 1000,
    same_output: hashes.size === 1,
  };
});
console.log(JSON.stringify({ summary }));
