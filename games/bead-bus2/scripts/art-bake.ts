// 出图批量实测（游戏专属脚本，ADR-0038 §1）：链路 × 种子逐个提交 → 等结束 → 下载落成的件 → 拼对照图 + 摘要。
// 同链路、同种子、同参数用同一个幂等键，重跑只取回已有的 Job，不重复花钱。付费链路会真实花钱（以 Job 的 cost 为准）。
//
// 用法（在仓库根）：
//   pnpm --filter @erp4/game-bead-bus2 art:bake --out <目录> --seed 101 --seed 102 \
//     --chain art_split_openai --chain 'art_pixel_openai={"candidates":1,"count":1}' [--params '{"quality":"low"}']
// --chain 可重复，`=` 后是这条链路自己的参数；--params 是所有链路共用的参数；种子由 --seed 注入。
// 产出：<目录>/<链路>-<种子>.<件>.png、summary.json、sheet.png（每行一个链路×种子，列是它落成的件）。
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { CARDS } from "../src/server/card/index.ts";
import { getItem, itemContent, type Job, producedItems, submitJob, waitJob } from "./api.ts";
import { contactSheet } from "./sheet.ts";

const { values } = parseArgs({
  options: {
    chain: { type: "string", multiple: true },
    seed: { type: "string", multiple: true },
    params: { type: "string" },
    out: { type: "string" },
    "timeout-s": { type: "string", default: "900" },
  },
});
if (values.chain === undefined || values.seed === undefined || values.out === undefined)
  throw new Error("usage: art:bake --out <dir> --chain <type[=json]>... --seed <n>... [--params <json>]");

const json = (text: string, what: string): Record<string, unknown> => {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    throw new Error(`${what} must be a JSON object`);
  return parsed as Record<string, unknown>;
};
const shared = values.params === undefined ? {} : json(values.params, "--params");
const chains = values.chain.map((spec) => {
  const at = spec.indexOf("=");
  return at < 0
    ? { type: spec, params: {} }
    : { type: spec.slice(0, at), params: json(spec.slice(at + 1), `--chain ${spec.slice(0, at)}`) };
});
const seeds = values.seed.map((s) => {
  const n = Number(s);
  if (!Number.isInteger(n) || n < 0) throw new Error(`--seed ${s} is not a non-negative integer`);
  return n;
});
const out = resolve(values.out);
const timeoutMs = Number(values["timeout-s"]) * 1000;
mkdirSync(out, { recursive: true });

interface Baked {
  readonly name: string;
  readonly job: Job;
  readonly items: Record<string, { id: string; title: unknown; file: string }>;
}

async function bake(type: string, seed: number, params: Record<string, unknown>): Promise<Baked> {
  const full = { ...shared, ...params, seed };
  // 数据版本进幂等键：改了卡池或提示词配置，同参数同种子要重新提交，不复用旧 Job。
  const digest = createHash("sha256")
    .update(JSON.stringify([full, CARDS.version]))
    .digest("hex")
    .slice(0, 10);
  const name = `${type}-${seed}`;
  const submitted = await submitJob(type, full, `bake-${type}-${seed}-${digest}`);
  const job = await waitJob(submitted.id, timeoutMs);
  const items: Baked["items"] = {};
  for (const [role, id] of Object.entries(producedItems(job))) {
    const file = join(out, `${name}.${role}.png`);
    writeFileSync(file, await itemContent(id));
    const attributes = (await getItem(id)).attributes as Record<string, unknown> | undefined;
    items[role] = { id, title: attributes?.title, file };
  }
  return { name, job, items };
}

// 同一种子的各链路并行跑（互不依赖），种子之间串行，免得一次压太多付费请求。
const baked: Baked[] = [];
for (const seed of seeds) baked.push(...(await Promise.all(chains.map((c) => bake(c.type, seed, c.params)))));

const usd = (job: Job) => (job.cost?.micros.USD ?? 0) / 1e6;
const summary = baked.map(({ name, job, items }) => ({
  name,
  job_id: job.id,
  state: job.state,
  cost_usd: usd(job),
  failure: job.failure === null ? null : { code: job.failure.code, detail: job.failure.detail ?? null },
  items,
}));
writeFileSync(join(out, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);

// 列序：画作在前，再角色、背景，其余按出现顺序。
const ORDER = ["item", "artwork", "sprite", "backdrop"];
const rank = (role: string) => (ORDER.includes(role) ? ORDER.indexOf(role) : ORDER.length);
const roles = [...new Set(baked.flatMap((b) => Object.keys(b.items)))].sort((a, b) => rank(a) - rank(b));
if (roles.length > 0) {
  const rows = baked.map((b) => roles.map((role) => (b.items[role] ? readFileSync(b.items[role].file) : null)));
  writeFileSync(join(out, "sheet.png"), contactSheet(rows));
}

for (const s of summary)
  console.log(
    [s.name, s.state, `${s.cost_usd.toFixed(4)} USD`, s.failure?.code ?? "", (s.failure?.detail ?? "").slice(0, 200)]
      .filter((x) => x !== "")
      .join("  "),
  );
console.log(
  `total ${summary.reduce((sum, s) => sum + s.cost_usd, 0).toFixed(4)} USD; sheet columns: ${roles.join(", ")}; out: ${out}`,
);
