// 程序画批量实测（游戏专属脚本，ADR-0038 §1）：链路 × 种子逐个提交 → 等结束 → 下载落成的件 → 拼对照图 + 摘要。全部免费。
// 同链路、同种子、同参数用同一个幂等键，重跑只取回已有的 Job。
//
// 用法（在仓库根）：
//   pnpm --filter @erp4/game-pixel-bus art:bake --out <目录> --seed 101 --seed 102 \
//     --chain art_chibi --chain 'art_icon={"size":"s17x18"}' [--params '{"size":"s38x52"}']
// --chain 可重复，`=` 后是这条链路自己的参数；--params 是所有链路共用的参数；种子由 --seed 注入。
// 产出：<目录>/<链路>-<种子>-<参数摘要>.<件>.png、summary.json、metrics.json、sheet.png（每行一个链路×种子，列是它落成的件）。
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { getItem, itemContent, producedItems, submitJob, waitJob } from "./api.ts";
import { type ArtResult, artResults, bakeIdentity, bakeVersion } from "./art-results.ts";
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
if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error("--timeout-s must be a positive number");
mkdirSync(out, { recursive: true });

async function bake(type: string, seed: number, params: Record<string, unknown>): Promise<ArtResult> {
  const full = { ...shared, ...params, seed };
  const version = bakeVersion(type);
  const { name, key } = bakeIdentity(type, seed, full, version);
  const submitted = await submitJob(type, full, key);
  const job = await waitJob(submitted.id, timeoutMs);
  const items: ArtResult["items"] = {};
  for (const [role, id] of Object.entries(producedItems(job))) {
    const file = join(out, `${name}.${role}.png`);
    writeFileSync(file, await itemContent(id));
    const item = await getItem(id);
    const attributes = item.attributes as Record<string, unknown>;
    items[role] = { id, title: attributes.title, file, attributes };
  }
  return { chain: type, configuration: { ...shared, ...params }, name, job, items };
}

// 同一种子的各链路并行跑（互不依赖），种子之间串行。
const attempts: ArtResult[] = [];
for (const seed of seeds) attempts.push(...(await Promise.all(chains.map((c) => bake(c.type, seed, c.params)))));

const baked = [...new Map(attempts.map((row) => [row.job.id, row])).values()];
const metrics = artResults(baked);
writeFileSync(join(out, "metrics.json"), `${JSON.stringify(metrics, null, 2)}\n`);
const summary = baked.map(({ name, job, items }) => ({
  name,
  job_id: job.id,
  state: job.state,
  failure: job.failure === null ? null : { code: job.failure.code, detail: job.failure.detail ?? null },
  items,
}));
writeFileSync(join(out, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);

const roles = [...new Set(baked.flatMap((b) => Object.keys(b.items)))];
if (roles.length > 0) {
  const rows = baked.map((b) => roles.map((role) => (b.items[role] ? readFileSync(b.items[role].file) : null)));
  writeFileSync(join(out, "sheet.png"), contactSheet(rows));
}

for (const s of summary)
  console.log(
    [s.name, s.state, s.failure?.code ?? "", (s.failure?.detail ?? "").slice(0, 200)]
      .filter((x) => x !== "")
      .join("  "),
  );
console.log(`sheet columns: ${roles.join(", ")}; out: ${out}`);

for (const m of metrics)
  console.log(
    `${m.chain} ${JSON.stringify(m.configuration)}: jobs ${m.jobs}, failed ${m.failed}, artworks ${m.artworks}, picture hit ${m.picture_hit}`,
  );
