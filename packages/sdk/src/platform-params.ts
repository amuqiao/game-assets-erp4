// 平台给游戏生产类型与批量类型加的参数（ADR-0025 §1–§2）：保留键 `preference`、`target_grade` 与排名批量的 `recommend`。引擎按它们跑，装配校验
// 按它们检查预设，`@erp4/sdk/testing` 的 Job 夹具按它们解析参数，三处用同一份纯函数（ADR-0027 §7）。
import { z } from "zod";
import type { BatchJobDeclaration, ProductionJobDeclaration } from "./jobs.ts";
import { hasProductGrades, type ProductDeclaration } from "./products.ts";
import { gradeRef, X_REF } from "./refs.ts";
import { jsonSchemaOf } from "./schema.ts";

/** 声明了偏好的类型的 `preference` 参数（取值限于允许的偏好，默认取声明的默认）。 */
function preferenceParam(job: ProductionJobDeclaration): Record<string, z.ZodType> {
  const [first, ...rest] = job.preferences?.allowed ?? [];
  return first === undefined || job.preferences === undefined
    ? {}
    : { preference: z.enum([first, ...rest]).default(job.preferences.default) };
}

/** 产物必须来自本游戏已经登记的产品。 */
function productOf(products: readonly ProductDeclaration[], productId: string): ProductDeclaration {
  const product = products.find((p) => p.id === productId);
  if (product === undefined) throw new Error(`No declaration for product ${productId}`);
  return product;
}

/** 生产参数只为启用分级的产品添加 target_grade，并保留声明元数据。 */
export function productionParams(job: ProductionJobDeclaration, products: readonly ProductDeclaration[]): z.ZodObject {
  const product = productOf(products, job.product);
  const params = job.params.extend({
    ...preferenceParam(job),
    ...(hasProductGrades(product) ? { target_grade: gradeRef(job.product).optional() } : {}),
  });
  const metadata = job.params.meta();
  return metadata === undefined ? params : params.meta(metadata);
}

/** 排名批量推荐几件的上限（同计划条数上限，ADR-0015 §7）。 */
export const RECOMMEND_MAX = 50;

/**
 * 批量类型接受的参数：游戏自己的，加上平台参数——`target_grade`（产品的，`select: MATCHED` 时必填，ADR-0015 §7）；
 * 排名批量（`ranking`）的 `preference`（取值限于批量声明的偏好）与 `recommend`（推荐几件），否则条目类型声明了偏好时
 * 的 `preference`（交给每个条目）。
 */
export function batchParams(
  batch: Pick<BatchJobDeclaration, "params" | "select" | "ranking">,
  entry: ProductionJobDeclaration,
  products: readonly ProductDeclaration[],
): z.ZodObject {
  const product = productOf(products, entry.product);
  if (batch.select === "MATCHED" && !hasProductGrades(product))
    throw new Error(`MATCHED batch requires grading for product ${product.id}`);
  const target = gradeRef(entry.product);
  const ranking = batch.ranking;
  const [first, ...rest] = ranking?.preferences.allowed ?? [];
  const own =
    ranking === undefined || first === undefined
      ? preferenceParam(entry)
      : {
          preference: z.enum([first, ...rest]).default(ranking.preferences.default),
          recommend: z.int().min(0).max(RECOMMEND_MAX).default(ranking.recommend),
        };
  const params = batch.params.extend({
    ...own,
    ...(hasProductGrades(product) ? { target_grade: batch.select === "MATCHED" ? target : target.optional() } : {}),
  });
  const metadata = batch.params.meta();
  return metadata === undefined ? params : params.meta(metadata);
}

/**
 * 批量交给每个条目的平台参数（受理时并进条目参数，`plan.ts` 与测试夹具同一份）：`target_grade`；不排名时还有
 * `preference`。排名批量的偏好只用于批量自己的排名，不交给条目。
 */
export function entryPlatformParams(
  batch: Pick<BatchJobDeclaration, "ranking">,
  params: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  return {
    ...(batch.ranking !== undefined || params.preference === undefined ? {} : { preference: params.preference }),
    ...(params.target_grade === undefined ? {} : { target_grade: params.target_grade }),
  };
}

/**
 * 生产与批量受理时一并绑定的「随附输入」（ADR-0042 §6）：顶层参数 `parameter` 是单件件引用（`itemRef(product)`）时，
 * 该产品里声明了 `propagate` 的来源角色 `source` 的直接来源，按角色 `<parameter>.<source>` 并入本 Job 的输入并加锁，
 * 游戏用 `readInput("<parameter>.<source>", i)` 读（如画风的参考图 `style.references`）。由参数 schema 与产品声明静态
 * 推出；引擎与测试夹具同一份。
 */
export interface AttachedInputRole {
  /** `<parameter>.<source>`。 */
  readonly role: string;
  readonly parameter: string;
  readonly product: string;
  readonly source: string;
  /** 来源角色是多件的：按来源顺序读，要给 index。 */
  readonly many: boolean;
}

/** 顶层属性的件引用（`x-ref`，可选参数也算）；数组里的引用不算单件。 */
function singleItemRef(property: unknown): string | null {
  if (typeof property !== "object" || property === null) return null;
  const ref = (property as Record<string, unknown>)[X_REF] as { kind?: unknown; product?: unknown } | undefined;
  return ref?.kind === "ITEM" && typeof ref.product === "string" ? ref.product : null;
}

/** 复合任务只开放受理绑定的顶层单件，运行时和 SDK 夹具共用。 */
export function compositeInputRoles(params: z.ZodObject) {
  const properties = jsonSchemaOf(params, "input").properties ?? {};
  return Object.entries(properties).flatMap(([role, field]) =>
    singleItemRef(field) === null ? [] : [{ role, many: false }],
  );
}

export function attachedInputRoles(products: readonly ProductDeclaration[], params: z.ZodObject): AttachedInputRole[] {
  const properties = (jsonSchemaOf(params, "input").properties ?? {}) as Record<string, unknown>;
  return Object.entries(properties).flatMap(([parameter, property]) => {
    const product = singleItemRef(property);
    if (product === null) return [];
    return (products.find((p) => p.id === product)?.sources ?? [])
      .filter((s) => s.propagate === true)
      .map((s) => ({ role: `${parameter}.${s.role}`, parameter, product, source: s.role, many: s.many !== undefined }));
  });
}
