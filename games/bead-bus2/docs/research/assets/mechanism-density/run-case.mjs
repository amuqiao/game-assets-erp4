// RS-13 机制密度出关实测：进程内跑一例 level_make（准入 → 构造 → 精测 → 挑选 / 兜底），无数据库、无供应商。
// 与 test/perf/support/run-level-config.mjs 同一路径（runProduction 递归真实执行子 Job），但支持叠加参数 `mechanisms`
// 与 teach-* 规格，并多记机制名额、实际个数、起点结局与基础关快测胜率。不改 src；只读观察口。
// 用法（仓库根目录）：node games/bead-bus2/docs/research/assets/mechanism-density/run-case.mjs <画作文件名> <规格> <叠加> <种子>
// 输出一行 JSON 到 stdout。
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { runProduction } from "@erp4/sdk/testing";
import { beadBus2Game } from "../../../../module.ts";
import { drawCounts, l2, resolveSpec, STREAMS, slotRange } from "../../../../src/shared/index.ts";

const gameRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const testset = resolve(gameRoot, "docs/research/assets/prompt-tuning/testset-v3");
const round = (v) => Math.round(v * 1000) / 1000;

const [artwork, spec, overlay, seedText] = process.argv.slice(2);
if (seedText === undefined) throw new Error("usage: run-case.mjs <artwork.png> <spec> <none|light|medium|heavy> <seed>");
const seed = Number(seedText);
const match = /^(s\d+x\d+)_(.+)\.png$/.exec(artwork);
if (match === null) throw new Error(`bad artwork name ${artwork}`);
const size = match[1];
const bytes = readFileSync(resolve(testset, artwork));
const input = {
  item_id: "rs13-artwork",
  product: "artwork",
  attributes: { title: match[2] },
  content: new Uint8Array(bytes),
  media_type: "image/png",
};
const params = { artwork: input.item_id, spec, seed, candidates: 1, count: 1 };
if (overlay !== "none") params.mechanisms = overlay;

const builds = [];
let current = null;
const started = performance.now();
const cpu0 = process.cpuUsage();
let output = null;
let failure = null;
try {
  const run = await runProduction(beadBus2Game, "bead_bus2.level_make", params, {
    inputs: { artwork: [input] },
    observe: {
      childStarted: (call) => {
        current = { type: call.type, params: call.params, cpu0: process.cpuUsage(), raw: null };
      },
      computed: (info) => {
        if (info.jobType === "bead_bus2.level_build" && current !== null) current.raw = info.output;
      },
      childEnded: (call, end) => {
        const c = process.cpuUsage(current.cpu0);
        const cpu_ms = round((c.user + c.system) / 1000);
        if (call.type === "bead_bus2.level_build") builds.push({ ...current, cpu_ms, end });
        current = null;
      },
    },
  });
  output = run.output.items.map((item) => item.attributes);
} catch (error) {
  failure = { code: error.code ?? error.name, detail: error.detail ?? error.message };
}
const cpu = process.cpuUsage(cpu0);

// 构造子 Job（1 候选只有 1 个）：起点结局、基础关快测胜率、名额。
const build = builds[0] ?? null;
let buildInfo = null;
if (build !== null && build.raw !== null) {
  const raw = build.raw;
  const resolved = resolveSpec(build.params.spec, size);
  const cars = build.params.fleet.length;
  const density = resolved.mechanisms !== null && "density" in resolved.mechanisms ? resolved.mechanisms : null;
  const candidate = BigInt(build.params.candidate_seed);
  const baseSteps = (raw.trace ?? []).filter((s) => s.op === "BASE");
  const quota = (start) => {
    if (density === null) return null;
    const n = drawCounts(density.density, density.weights, cars, STREAMS.mech(candidate, start));
    // 一个名额一个机制，双车一对算一个（与 drawCounts、mech_total 同口径）。
    return { ...n, slots: n.freeze + n.mystery + n.tunnel + n.pair };
  };
  buildInfo = {
    status: raw.status,
    code: raw.code ?? null,
    detail: raw.status === "BUILT" ? null : raw.detail,
    evaluations: raw.evaluations,
    cars,
    resolved_mechanisms: resolved.mechanisms,
    slot_range: density === null ? null : slotRange(density.density, cars),
    picked_start: raw.start ?? null,
    starts: raw.starts ?? null,
    start_ends: raw.startEnds ?? null,
    mechanism_short: (raw.startEnds ?? []).filter((e) => e === "MECHANISM_SHORT").length,
    quota_picked: raw.status === "BUILT" ? quota(raw.start) : null,
    // 各起点的基础关（摆完机制、加难前）快测 L2：wins/games；撤回的基础关（违约）也记，SHORT 的没有对局。
    base: baseSteps.map((s) => ({
      start: s.start,
      accepted: s.accepted,
      reason: s.reason,
      wins: s.wins,
      games: s.games,
      quota: quota(s.start),
    })),
    quick: raw.quick ?? null,
    extra: raw.extra ?? null,
    reached: raw.reached ?? null,
    accepted_ops: (raw.trace ?? []).filter((s) => s.accepted && s.op !== "BASE").length,
    cpu_ms: build.cpu_ms,
  };
}

const attrs = output?.[0] ?? null;
const tier = attrs === null ? null : resolveSpec(builds[0].params.spec, size).difficulty.tier;
const [lo, hi] = tier === null ? [null, null] : l2.tiers[tier];
const rate = attrs?.win_rate ?? null;
const row = {
  artwork,
  size,
  title: match[2],
  spec,
  overlay,
  seed,
  state: failure === null ? "SUCCEEDED" : "FAILED",
  failure,
  cpu_ms: round((cpu.user + cpu.system) / 1000),
  elapsed_ms: round(performance.now() - started),
  tier,
  tier_range: tier === null ? null : [lo, hi],
  win_rate: rate,
  direction: rate === null ? null : rate < lo ? "偏难" : rate > hi ? "偏易" : "命中",
  build: buildInfo,
  attributes: attrs,
};
console.log(JSON.stringify(row));
