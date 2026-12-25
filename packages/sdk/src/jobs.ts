// Game Job types (ADR-0014 §2, ADR-0025): production (1..N items), batch (a frozen plan of production entries),
// composite (orchestrates children, produces nothing itself) and plain. Parameters and results are zod schemas.
import type { z } from "zod";
import type { AttributeValues } from "./attributes.ts";
import type { GameContext, OrchestrationContext } from "./context.ts";
import type { BatchSelect, GameQueue, JobVisibility } from "./enums.ts";

export interface RetryPolicy {
  readonly max: number;
  readonly backoff_ms: number;
  /** Error codes that are retried automatically. */
  readonly on: readonly string[];
}

export interface ProducedFile {
  readonly bytes: Uint8Array;
  readonly media_type: string;
}

export interface ProducedItem {
  /** 导入时标明仅供对照。此标志只能限制用途，不能授权采用。 */
  readonly reference_only?: true;
  readonly attributes: AttributeValues;
  readonly content: ProducedFile;
  readonly report?: ProducedFile;
}

export interface ProductionOutput {
  readonly items: readonly ProducedItem[];
}

/** 随受信镜像部署的建模器；只映射声明允许进入执行器的参数。 */
export interface ModelBuilderDeclaration<P extends z.ZodObject = z.ZodObject> {
  readonly id: string;
  readonly version: number;
  readonly source_sha256: string;
  /** 同一模型在同一受信镜像按顺序出多张原图，按操作顺序产件。 */
  readonly series?: {
    readonly operations: readonly string[];
    modelAttributes(params: z.output<P>): { name: string; origin: string; license: string };
  };
  /** 同次建模烘焙一张 PNG 时，模型作为原图的生产来源随成功事务保存。 */
  readonly bake?: {
    readonly operation: string;
    delivery?(params: z.output<P>, bounds: readonly number[]): Record<string, unknown>;
    modelAttributes(params: z.output<P>): { name: string; origin: string; license: string };
  };
  params(params: z.output<P>): Readonly<Record<string, unknown>>;
}

export interface JobExample {
  readonly title: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly diagram?: {
    readonly edges: readonly { readonly source: string; readonly target: string }[];
  };
}

interface JobBase<P extends z.ZodObject> {
  /** `<namespace>.<name>`, lower snake segments, unique in the game and across platform module types. */
  readonly type: string;
  readonly title: string;
  readonly description: string;
  readonly visibility?: JobVisibility;
  readonly params: P;
  /** 示例输入与编排说明，不参与受理、调度与恢复。 */
  readonly examples?: readonly JobExample[];
  /** Codes the type may fail with: the game's own or platform codes. */
  readonly errors?: readonly string[];
  /**
   * 平台给游戏的队列之一（`GAME_QUEUES`）；不声明时叶子进默认叶子队列、普通编排进编排队列。批量及直接等待普通编排的复合任务进批量队列。CPU 叶子
   * （调用 `ctx.compute`）声明 `jobs.compute`，只能是 LEAF；子 Job 主要是 CPU 叶子的编排声明
   * `jobs.compute_orchestration`，只能是 ORCHESTRATED（ADR-0015 §3）。
   */
  readonly queue?: GameQueue;
  readonly timeout_ms?: number;
  /** Whether a run may cost money (paid generation inside). */
  readonly paid?: boolean;
  /** 当前编排中检查点的中文标题（G3）。键与实际步骤名一致，类型内唯一，标题非空。 */
  readonly steps?: readonly { readonly key: string; readonly title: string }[];
}

type Leaf<P extends z.ZodObject, R> = {
  readonly execution: "LEAF";
  /** One step, must be safe to run again. */
  execute(ctx: GameContext<z.output<P>>, params: z.output<P>): Promise<R>;
  readonly retry?: RetryPolicy;
};

type Orchestrated<P extends z.ZodObject, R> = {
  readonly execution: "ORCHESTRATED";
  run(ctx: OrchestrationContext<z.output<P>>, params: z.output<P>): Promise<R>;
  /**
   * Job types `run` may submit as children: this game's or platform module types. The engine refuses any other child
   * and walks these for the queue dead-lock check (ADR-0015 §3).
   */
  readonly child_types: readonly string[];
};

export type ProductionJobDeclaration<P extends z.ZodObject = z.ZodObject> = JobBase<P> & {
  readonly kind: "PRODUCTION";
  /** 使用已生成的正式渲染记录，平台校验 model 与 render_id 的归属。 */
  readonly model_render_source?: boolean;
  readonly model_builder?: ModelBuilderDeclaration<P>;
  /** The product it makes. */
  readonly product: string;
  /** Source roles of that product whose items it consumes. */
  readonly inputs?: readonly string[];
  /** 1–20 items per run. */
  readonly max_items: number;
  /** Preference ids allowed in `params.preference` and the default. */
  readonly preferences?: { readonly allowed: readonly string[]; readonly default: string };
  /** How many of the ranked items are recommended. */
  readonly recommend?: number;
} & (Leaf<P, ProductionOutput> | Orchestrated<P, ProductionOutput | FinishOutput>);

/** 最后一步的纯加工。只在产件存储步骤内计算，检查点仅保存存储引用。 */
type FinishOutput = (compute: GameContext<unknown>["compute"]) => Promise<ProductionOutput>;

/**
 * A ranking batch (ADR-0015 §7, ADR-0025 §2): once every entry ended, the batch ranks the items of all its succeeded
 * entries with its own preference and recommends the first `recommend` (a batch parameter, defaulting to this). The
 * entry type declares no preference (its items are never recommended on their own) and the batch selects `ALL`.
 */
export interface BatchRanking {
  /** Default of the batch parameter `recommend` (0–50). */
  readonly recommend: number;
  /** Preference ids allowed in the batch's `params.preference` and the default. */
  readonly preferences: { readonly allowed: readonly string[]; readonly default: string };
}

export type BatchJobDeclaration<P extends z.ZodObject = z.ZodObject> = JobBase<P> & {
  readonly kind: "BATCH";
  /** The production type each entry runs. */
  readonly entry_type: string;
  /** Pure: the entries' parameters (1–50), frozen at acceptance. */
  plan(params: z.output<P>): readonly Readonly<Record<string, unknown>>[];
  readonly select: BatchSelect;
  readonly ranking?: BatchRanking;
};

export type CompositeJobDeclaration<
  P extends z.ZodObject = z.ZodObject,
  R extends z.ZodType = z.ZodType,
> = JobBase<P> & {
  readonly kind: "COMPOSITE";
  /** 本编排约定的正式产品，可为空。不包含临时证据和仅用于处理的中间件。 */
  readonly products: readonly string[];
  readonly result: R;
} & Orchestrated<P, z.output<R>>;

export type PlainJobDeclaration<P extends z.ZodObject = z.ZodObject, R extends z.ZodType = z.ZodType> = JobBase<P> & {
  readonly kind: "PLAIN";
  readonly result: R;
} & (Leaf<P, z.output<R>> | Orchestrated<P, z.output<R>>);

export type JobDeclaration<P extends z.ZodObject = z.ZodObject, R extends z.ZodType = z.ZodType> =
  | ProductionJobDeclaration<P>
  | BatchJobDeclaration<P>
  | CompositeJobDeclaration<P, R>
  | PlainJobDeclaration<P, R>;

export type AnyJobDeclaration = JobDeclaration;

/** Declares a Job type; identity at runtime, typed so `execute`/`run`/`plan` see the parsed parameters. */
export function defineJob<P extends z.ZodObject, R extends z.ZodType = z.ZodType>(
  declaration: JobDeclaration<P, R>,
): JobDeclaration<P, R> {
  return declaration;
}
