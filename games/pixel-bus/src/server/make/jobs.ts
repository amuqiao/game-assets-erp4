import { defineJob } from "@erp4/sdk";
import { JOB_NAMESPACE } from "../../shared/game.ts";
import { high32, splitMix64 } from "../../shared/index.ts";
import {
  executeLevelBuild,
  executeLevelMeasure,
  LEVEL_BUILD,
  LEVEL_COUNT,
  LEVEL_MEASURE,
  LevelBuildParams,
  LevelBuildResult,
  LevelMakeParams,
  LevelMeasureParams,
  LevelMeasureResult,
  LevelsMakeParams,
  runLevelMake,
} from "../index.ts";

/** 出关 Job 声明：编排根、构造候选、精测候选、批量出关。 */

// ---- 出关（B2-0010，R35） ---------------------------------------------------------------------------------------

const MINUTE = 60_000;

/**
 * 出关（B2-0010 §1–§2）：按规格 + 种子生产。准入（取 N、合并、特征、车队、目标点）→ 每个候选一个 `level_build` 子 Job
 * （按波，每波至多 8 个）→ 要精测的候选各一个 `level_measure` 子 Job → 挑选 → 落件。命中不了规格照样产出损失最小的
 * 可解关，`spec_hit = false`。
 */
export const levelMake = defineJob({
  type: `${JOB_NAMESPACE}.level_make`,
  title: "出关",
  description:
    "按规格与种子出关。规格写难度模型与难度区间；出关配置可调排布、加难选择、停止规则与快测局数，精测与判档由难度模型给出。报告按出关链路记录每一步与结论",
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  // 子 Job 主要是 `jobs.compute` 上的 CPU 叶子：限制同时开跑的编排个数，超出的在根排队阶段等（ADR-0015 §3，M7）。
  queue: "jobs.compute_orchestration",
  product: "level",
  inputs: ["artwork"],
  max_items: LEVEL_COUNT.max,
  child_types: [LEVEL_BUILD, LEVEL_MEASURE],
  errors: [
    "PIXEL_BUS_SPEC_INVALID",
    "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
    "PIXEL_BUS_BASE_UNBUILDABLE",
    "PIXEL_BUS_READINGS_UNKNOWN",
    "PIXEL_BUS_CONSTRAINT_UNMET",
  ],
  params: LevelMakeParams,
  steps: [
    { key: "admit", title: "准入" },
    { key: "pick", title: "挑选" },
    { key: "fallback", title: "兜底" },
    { key: "emit", title: "落件" },
  ],
  timeout_ms: 60 * MINUTE,
  run: runLevelMake,
});

/** 一个候选（B2-0010 §2 ②）：排布策略构造基础关 → 朝 L2 胜率目标点受控加难 O1–O4；纯计算，崩溃整段重跑结果一致。 */
export const levelBuild = defineJob({
  type: LEVEL_BUILD,
  title: "构造候选",
  description: "一个候选：按排布策略构造基础关，再朝 L2 胜率目标点受控加难，给出关卡、见证、快测 L2 胜率与加难轨迹",
  kind: "PLAIN",
  execution: "LEAF",
  visibility: "INTERNAL",
  queue: "jobs.compute",
  params: LevelBuildParams,
  result: LevelBuildResult,
  // 只防挂死：现阶段不设耗时上限，单关超 30 分钟才考虑调优（R52），超时不先于这条界线截断（B2-0010 §7）。
  timeout_ms: 30 * MINUTE,
  execute: executeLevelBuild,
});

/** 一个候选的精测（B2-0008 §4）：L1、L2 各 512 局（独立子流）、结构读数与错误成本、诊断；可选深测（L3、信息代价）。 */
export const levelMeasure = defineJob({
  type: LEVEL_MEASURE,
  title: "精测候选",
  description:
    "一个候选的精测：L2、L1 胜率各 512 局，车位压力、关键步数、致命率、陷阱深度、盲发，可见贪心与随机胜率；可选深测 L3 与信息代价",
  kind: "PLAIN",
  execution: "LEAF",
  visibility: "INTERNAL",
  queue: "jobs.compute",
  params: LevelMeasureParams,
  result: LevelMeasureResult,
  timeout_ms: 30 * MINUTE,
  execute: executeLevelMeasure,
});

/**
 * 批量出关（B2-0010 §1）：每条一个出关，plan 写显式种子（条目自带优先，否则批量种子流第 i 个输出的高 32 位），重新
 * 提交得到同样的关卡；一批可以混合不同画作与规格。`select: ALL`：生产不朝档位优化，档位产出后由阶梯判（Q10-2）。
 */
export const levelsMake = defineJob({
  type: `${JOB_NAMESPACE}.levels_make`,
  title: "批量出关",
  description: "按清单为每张画作出关（每条一个「出关」，每批最多 8 条），种子写死在每条里，重新提交得到同样的关卡",
  kind: "BATCH",
  entry_type: `${JOB_NAMESPACE}.level_make`,
  select: "ALL",
  params: LevelsMakeParams,
  plan: (params) => {
    const derived = splitMix64(BigInt(params.seed), params.entries.length);
    return params.entries.map((entry, index) => ({
      artwork: entry.artwork,
      spec: entry.spec,
      mechanisms: entry.mechanisms,
      seed: entry.seed ?? high32(derived[index] as bigint),
      candidates: params.candidates,
      count: params.count,
    }));
  },
});
