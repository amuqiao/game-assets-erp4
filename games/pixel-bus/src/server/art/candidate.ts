// 画作候选只在这里变成产品。测量、报告和 PNG 使用同一份最终网格，审核状态由平台维护。
import type { ProducedFile, ProducedItem } from "@erp4/sdk";
import type { Grid } from "../../shared/artwork/image.ts";
import type { ArtSize } from "../../shared/artwork/sizes.ts";
import type { Usage } from "../usage.ts";
import { artworkAttributes, artworkPng, PNG_MEDIA_TYPE, type SourceKind } from "./artwork-file.ts";
import { type Evaluation, evaluate } from "./evaluate.ts";

/** 链路的身份：Job 类型是 `pixel_bus.<key>`，画作属性 `chain` 记 key、`chain_version` 记版本（改生成算法即 +1）。 */
export interface ChainInfo {
  readonly key: string;
  readonly title: string;
  readonly version: number;
  readonly source_kind: SourceKind;
}

/** 链路出的一个候选：网格、保真分（没有原图可比为 null）、简短说明（旋钮或来源）与链路自己的拒收原因。 */
export interface ChainCandidate {
  /** 原生网格只验收，不得二次合色。 */
  readonly exact?: boolean;
  /** 导入时由人选定；省略即实验，程序画只供自测（B2-0020）。 */
  readonly usage?: Usage;
  readonly grid: Grid;
  readonly fidelity: number | null;
  readonly detail: string;
  readonly problems?: readonly string[];
  /** 候选自带的名称（如按题材生图）；不给用「链路名 #种子-序号」。 */
  readonly title?: string;
  /** 候选自带的属性（如抽卡的取景），落件时并进件的属性。 */
  readonly attributes?: Readonly<Record<string, string | number>>;
}

export interface Evaluated {
  readonly candidate: ChainCandidate;
  readonly evaluation: Evaluation;
  readonly problems: readonly string[];
}

export function inspectCandidate(candidate: ChainCandidate, size: ArtSize): Evaluated {
  const evaluation = evaluate(candidate.grid, size, candidate.fidelity);
  return { candidate, evaluation, problems: [...evaluation.problems, ...(candidate.problems ?? [])] };
}

export function candidateItem(
  chain: ChainInfo,
  size: ArtSize,
  title: string,
  inspected: Evaluated,
  report: ProducedFile,
  extra: ProducedItem["attributes"],
): ProducedItem {
  const { candidate, evaluation, problems } = inspected;
  if (problems.length) throw new Error(`拒收的候选不能落件：${problems.join("；")}`);
  return {
    attributes: {
      ...extra,
      ...candidate.attributes,
      ...artworkAttributes(
        { title, size, source_kind: chain.source_kind, usage: candidate.usage ?? "experiment" },
        candidate.grid,
        candidate.fidelity,
        evaluation.picture,
      ),
      chain: chain.key,
      chain_version: chain.version,
    },
    content: { bytes: artworkPng(candidate.grid), media_type: PNG_MEDIA_TYPE },
    report,
  };
}
