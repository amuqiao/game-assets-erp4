// `describeJobContract`（ADR-0027 §7）：游戏给出用例（参数、输入件、种子、平台子类型替身），生成 Job 接入测试：
// 1. 每个 PLAIN / COMPOSITE / PRODUCTION 用例经 `runJob` 跑通，PRODUCTION 产出件的属性合产品声明；
// 2. 同参数、同输入、同种子再跑一次，与第 1 次的产出（件属性、原件与报告的字节、结果）逐字节相同；
// 3. BATCH 类型只跑纯 `plan(params)`：每条参数经条目类型的生产参数 schema 解析通过，并抽第 1 条经 `runJob` 跑；
// 4. 游戏声明的每个 Job 类型（含内部子类型）都被至少一个用例执行到（平台类型不计）。
// 用例用小参数（最小尺寸、最少候选）：unit 层单例有 5 秒上限（ADR-0037 §1）。
import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import { RESERVED_PARAM_KEYS } from "../enums.ts";
import type { GameDeclaration } from "../game.ts";
import type { ProductionJobDeclaration } from "../jobs.ts";
import { batchParams, entryPlatformParams, productionParams } from "../platform-params.ts";
import { attributeIssuesOf } from "./attributes.ts";
import { type JobRun, type RunJobOptions, runJob } from "./run-job.ts";

export interface JobContractCase
  extends Pick<
    RunJobOptions,
    | "buildModel"
    | "readModelRender"
    | "inputs"
    | "evidence"
    | "audio_evidence"
    | "audio_model_problems"
    | "seed"
    | "now"
    | "stubs"
    | "overrides"
  > {
  /** 用例名，在一个游戏里唯一。 */
  readonly name: string;
  readonly type: string;
  readonly params: unknown;
}

const PLAN_MIN = 1;
const PLAN_MAX = 50;

const digest = (bytes: Uint8Array) => `${bytes.byteLength}:${createHash("sha256").update(bytes).digest("hex")}`;

/** 一次运行的可比较形状：件属性、原件与报告的字节摘要、结果。 */
function shapeOf(run: JobRun) {
  return {
    items: (run.output?.items ?? []).map((item) => ({
      attributes: item.attributes,
      content: { media_type: item.content.media_type, bytes: digest(item.content.bytes) },
      report:
        item.report === undefined ? null : { media_type: item.report.media_type, bytes: digest(item.report.bytes) },
    })),
    result: run.result,
  };
}

/** 批量的计划：与 `modules/production/application/plan.ts` 同口径（条数、保留键、条目参数解析），纯函数。 */
function planOf(game: GameDeclaration, type: string, params: unknown): Record<string, unknown>[] {
  const batch = game.jobs.find((j) => j.type === type);
  if (batch?.kind !== "BATCH") throw new Error(`${type} is not a BATCH type of ${game.id}`);
  const entry = game.jobs.find((j) => j.type === batch.entry_type) as ProductionJobDeclaration;
  const parsed = batchParams(batch, entry, game.products).parse(params) as Record<string, unknown>;
  const entries = batch.plan(parsed as never);
  if (entries.length < PLAN_MIN || entries.length > PLAN_MAX)
    throw new Error(`Batch ${type}: the plan has ${entries.length} entries, it must have ${PLAN_MIN}-${PLAN_MAX}`);
  return entries.map((raw, index) => {
    const reserved = RESERVED_PARAM_KEYS.filter((key) => key in raw);
    if (reserved.length > 0) throw new Error(`Batch ${type}: plan entry ${index} sets platform keys ${reserved}`);
    const merged = {
      ...(JSON.parse(JSON.stringify(raw)) as Record<string, unknown>),
      ...entryPlatformParams(batch, parsed),
    };
    return productionParams(entry, game.products).parse(merged) as Record<string, unknown>;
  });
}

export function describeJobContract(game: GameDeclaration, cases: readonly JobContractCase[]): void {
  const names = new Set<string>();
  for (const c of cases) {
    if (names.has(c.name)) throw new Error(`Job contract of ${game.id}: duplicate case name "${c.name}"`);
    names.add(c.name);
    if (!game.jobs.some((j) => j.type === c.type))
      throw new Error(`Job contract of ${game.id}: case "${c.name}" names unknown Job type ${c.type}`);
  }
  const optionsOf = (c: JobContractCase): RunJobOptions => ({
    ...(c.buildModel === undefined ? {} : { buildModel: c.buildModel }),
    ...(c.inputs === undefined ? {} : { inputs: c.inputs }),
    ...(c.readModelRender === undefined ? {} : { readModelRender: c.readModelRender }),
    ...(c.evidence === undefined ? {} : { evidence: c.evidence }),
    ...(c.audio_evidence === undefined ? {} : { audio_evidence: c.audio_evidence }),
    ...(c.audio_model_problems === undefined ? {} : { audio_model_problems: c.audio_model_problems }),
    ...(c.seed === undefined ? {} : { seed: c.seed }),
    ...(c.now === undefined ? {} : { now: c.now }),
    ...(c.stubs === undefined ? {} : { stubs: c.stubs }),
    ...(c.overrides === undefined ? {} : { overrides: c.overrides }),
  });

  describe(`${game.id} Job contract`, () => {
    const firstRuns = new Map<string, JobRun>();
    const executed = new Set<string>();

    for (const c of cases) {
      const job = game.jobs.find((j) => j.type === c.type);
      if (job === undefined) continue;
      if (job.kind === "BATCH") {
        test(`${c.name}: plan() is deterministic and every entry parses as ${job.entry_type} parameters`, () => {
          const plan = planOf(game, c.type, c.params);
          expect(planOf(game, c.type, c.params)).toEqual(plan);
          expect(plan.length).toBeGreaterThanOrEqual(PLAN_MIN);
          executed.add(c.type);
        });
        test(`${c.name}: the first planned entry runs`, async () => {
          const [entry] = planOf(game, c.type, c.params);
          const run = await runJob(game, job.entry_type, entry, optionsOf(c));
          for (const type of run.executed) executed.add(type);
          checkProduced(game, run);
        });
        continue;
      }
      test(`${c.name}: runs${job.kind === "PRODUCTION" ? " and the produced attributes fit the product" : ""}`, async () => {
        const run = await runJob(game, c.type, c.params, optionsOf(c));
        firstRuns.set(c.name, run);
        for (const type of run.executed) executed.add(type);
        checkProduced(game, run);
      });
      test(`${c.name}: the same parameters, inputs and seed give the same output`, async () => {
        const first = firstRuns.get(c.name);
        if (first === undefined) throw new Error(`The first run of "${c.name}" failed: nothing to compare with`);
        const second = await runJob(game, c.type, c.params, optionsOf(c));
        expect(shapeOf(second)).toEqual(shapeOf(first));
      });
    }

    test("every declared Job type is run by at least one case (platform types do not count)", () => {
      const missing = game.jobs.map((j) => j.type).filter((type) => !executed.has(type));
      expect(missing).toEqual([]);
    });
  });
}

function checkProduced(game: GameDeclaration, run: JobRun): void {
  if (run.output === null) return;
  const job = game.jobs.find((j) => j.type === run.type) as ProductionJobDeclaration;
  const product = game.products.find((p) => p.id === job.product);
  if (product === undefined) throw new Error(`Product ${job.product} of ${job.type} is not declared`);
  expect(run.output.items.length).toBeGreaterThan(0);
  const measure = product.measure_content;
  const measured = product.attributes.filter((a) => a.source === "MEASURED").map((a) => a.name);
  run.output.items.forEach((item, index) => {
    // As production stores it (ADR-0042 §1): with `measure_content` the server reads the MEASURED attributes; the
    // game may not supply them.
    if (measure !== undefined)
      expect(Object.keys(item.attributes).filter((name) => measured.includes(name))).toEqual([]);
    const attributes = measure === undefined ? item.attributes : { ...item.attributes, ...measure(item.content.bytes) };
    expect(
      attributeIssuesOf(product, attributes).map((i) => `item ${index} ${i.path.join("/")}: ${i.code} ${i.message}`),
    ).toEqual([]);
  });
}
