// 登记表（ADR-0027 §9）：游戏声明里的一栏 `registries`，装游戏的工艺（可按名选用、互相比较的做法）与尺子（读数要带
// 「名字@版本」的量法）。只有一种机制：表（`kind`，以 `_craft` / `_ruler` 结尾）→ 项（`key`），身份 `kind/key@版本`。
// 项就是可直接调用的函数，带只读字段 `key`、`version`、`title`、`meta`（纯数据）；每次调用都按合同校验交付与约束。
// 表构造时一次校验全部项，构造后冻结，并带平台标记，装配时据此认出是工厂造的表。平台只校验、列出，选用由游戏的
// Job 骨架按名进行。工序与其余公共方法是普通函数，不登记。
import type { z } from "zod";
import { choice } from "./choice.ts";
import { isGameFailure } from "./errors.ts";

/** `kind` 与 `key` 的长度上限。 */
export const REGISTRY_NAME_MAX = 40;
const SNAKE = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;
/** 两种用途：工艺与尺子（§9.1）。 */
const KIND_SUFFIXES = ["_craft", "_ruler"] as const;
const MARK: unique symbol = Symbol.for("erp4.registry");
/** 项记下自己出自哪份合同（造表时核对）。 */
const OWNER: unique symbol = Symbol.for("erp4.registry.owner");

/** 表构造时发现的问题（一次报全）；是程序缺陷，在导入时抛出。 */
export class RegistryDefinitionError extends Error {
  readonly problems: readonly string[];

  constructor(kind: string, problems: readonly string[]) {
    super(`registry ${kind}: ${problems.join("; ")}`);
    this.name = "RegistryDefinitionError";
    this.problems = problems;
  }
}

/** 交付不合合同：项自身抛错、交付不合格式、违反约束。是程序缺陷，引擎归为 `JOB_EXECUTION_ERROR`。 */
export type ContractStage = "FAILED" | "OUTPUT_INVALID" | "INVARIANT_VIOLATED";

export class RegistryContractError extends Error {
  /** 文本身份 `kind/key@版本`。 */
  readonly identity: string;
  readonly stage: ContractStage;
  readonly problems: readonly string[];

  constructor(identity: string, stage: ContractStage, problems: readonly string[], options?: { cause?: unknown }) {
    super(`${identity} ${stage}: ${problems.join("; ")}`, options);
    this.name = "RegistryContractError";
    this.identity = identity;
    this.stage = stage;
    this.problems = problems;
  }
}

/** 项的函数形状：合同没有上下文（`C` 为 `undefined`）时只收入参。 */
export type EntryFn<I, O, C> = [C] extends [undefined] ? (input: I) => O : (input: I, ctx: C) => O;

/** 项的只读字段。 */
export interface EntryInfo<M> {
  readonly key: string;
  /** 正整数；同输入同种子可能给出不同输出即 +1。 */
  readonly version: number;
  /** 中文名（报告、参数选项与属性枚举用）。 */
  readonly title: string;
  /** 纯数据（合同的 `meta` 声明；没有声明时为 `undefined`）。 */
  readonly meta: M;
}

/** 表里的一项：可直接调用的函数 + 只读字段。 */
export type Entry<I, O, C, M> = EntryFn<I, O, C> & EntryInfo<M>;

/** 合同：一份合同对应一张表（`kind`）；输入、交付、约束、只给合同测试用的上下文工厂与示例；`meta` 声明项必须带的纯数据。 */
export interface RegistryContract<IS extends z.ZodType, OS extends z.ZodType, C, M> {
  /** 表名：snake_case，以 `_craft`（工艺）或 `_ruler`（尺子）结尾。 */
  readonly kind: string;
  readonly meta?: z.ZodType<M>;
  readonly input: IS;
  readonly output: OS;
  /** 依赖输入的交付约束，返回违反的条目（英文）；没有违反返回空数组。 */
  readonly invariants?: (input: z.output<IS>, output: z.output<OS>) => readonly string[];
  /** 声明了，项才收第二个参数（类型即它的返回类型）；只给合同测试造上下文，生产里由骨架造。 */
  readonly context?: (seed: number) => C;
  /** 合同测试用的入参（按 `input` 解析），至少一份。 */
  readonly examples: readonly [z.input<IS>, ...z.input<IS>[]];
}

type DefineInfo<M> = { readonly key: string; readonly version: number; readonly title: string } & ([M] extends [
  undefined,
]
  ? { readonly meta?: undefined }
  : { readonly meta: M });

export interface RegistryContractHandle<IS extends z.ZodType, OS extends z.ZodType, C, M>
  extends RegistryContract<IS, OS, C, M> {
  /** 按合同写一项：字段 + 自己写逻辑的函数；当场校验字段，返回带校验的可调用项。 */
  define(info: DefineInfo<M>, fn: EntryFn<z.output<IS>, z.output<OS>, C>): Entry<z.output<IS>, z.output<OS>, C, M>;
}

/** 一张表。 */
export interface Registry<IS extends z.ZodType, OS extends z.ZodType, C, M> {
  readonly [MARK]: true;
  readonly kind: string;
  readonly title: string;
  readonly contract: RegistryContract<IS, OS, C, M>;
  /** 登记顺序（列表展示与平局按它）。 */
  readonly entries: readonly Entry<z.output<IS>, z.output<OS>, C, M>[];
  readonly keys: readonly string[];
  has(key: string): boolean;
  /** 按名取出可调用的项；未登记即抛 RangeError 并列出已登记的名。 */
  get(key: string): Entry<z.output<IS>, z.output<OS>, C, M>;
  /** 文本身份 `kind/key@版本`；`version` 缺省取当前版本，记录过的版本（如凭证据重放）显式传入。 */
  ref(key: string, version?: number): string;
  /** Job 参数用的带中文名的选项（`choice`）。 */
  choice(): ReturnType<typeof choice<Record<string, string>>>;
  /** 属性 ENUM 的 `enum_values`。 */
  enumValues(): { value: string; title: string }[];
}

// biome-ignore lint/suspicious/noExplicitAny: 装配校验与合同测试按任意合同处理表，不关心具体的输入、交付与上下文类型。
export type AnyRegistry = Registry<z.ZodType, z.ZodType, any, unknown>;

/** 是不是工厂造的表（装配校验用）。 */
export function isRegistry(value: unknown): value is AnyRegistry {
  return typeof value === "object" && value !== null && (value as { [MARK]?: unknown })[MARK] === true;
}

function nameProblems(what: string, name: unknown): string[] {
  if (typeof name !== "string" || !SNAKE.test(name)) return [`${what} ${String(name)} must be snake_case`];
  if (name.length > REGISTRY_NAME_MAX) return [`${what} ${name} is longer than ${REGISTRY_NAME_MAX} characters`];
  return [];
}

function kindProblems(kind: unknown): string[] {
  const problems = nameProblems("kind", kind);
  if (typeof kind === "string" && !KIND_SUFFIXES.some((suffix) => kind.endsWith(suffix)))
    problems.push(`kind ${kind} must end with ${KIND_SUFFIXES.join(" or ")}`);
  return problems;
}

/** `meta` 里的函数值（深查）：meta 只放纯数据，工厂与判断写成普通函数。 */
function functionPaths(value: unknown, path: string, seen = new Set<unknown>()): string[] {
  if (typeof value === "function") return [path];
  if (typeof value !== "object" || value === null || seen.has(value)) return [];
  seen.add(value);
  return Object.entries(value).flatMap(([k, v]) => functionPaths(v, `${path}.${k}`, seen));
}

function infoProblems(info: { key: unknown; version: unknown; title: unknown; meta?: unknown }, meta?: z.ZodType) {
  const problems = nameProblems("key", info.key);
  if (!Number.isSafeInteger(info.version) || (info.version as number) < 1)
    problems.push(`version ${String(info.version)} must be a positive integer`);
  if (typeof info.title !== "string" || info.title.trim() === "") problems.push("has no title");
  if (meta === undefined) {
    if (info.meta !== undefined) problems.push("has meta but the contract declares none");
  } else {
    problems.push(...functionPaths(info.meta, "meta").map((path) => `${path} is a function (meta is data)`));
    const parsed = meta.safeParse(info.meta);
    if (!parsed.success)
      for (const issue of parsed.error.issues)
        problems.push(`meta${issue.path.length > 0 ? `.${issue.path.join(".")}` : ""} ${issue.message}`);
  }
  return problems;
}

/** 调用语义（唯一实现）：执行 → 交付按合同解析 → 约束；每次调用都做，失败抛 `RegistryContractError`。 */
function invoke(
  identity: string,
  contract: RegistryContract<z.ZodType, z.ZodType, unknown, unknown>,
  fn: (...args: unknown[]) => unknown,
  args: readonly unknown[],
): unknown {
  let raw: unknown;
  try {
    raw = fn(...args);
  } catch (error) {
    if (isGameFailure(error)) throw error;
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    throw new RegistryContractError(identity, "FAILED", [message], { cause: error });
  }
  const parsed = contract.output.safeParse(raw);
  if (!parsed.success)
    throw new RegistryContractError(
      identity,
      "OUTPUT_INVALID",
      parsed.error.issues.map((i) => `${i.path.join(".") || "(output)"} ${i.message}`),
    );
  const violated = contract.invariants?.(args[0], parsed.data) ?? [];
  if (violated.length > 0) throw new RegistryContractError(identity, "INVARIANT_VIOLATED", violated);
  return parsed.data;
}

/** 声明一份合同（一张表）；合同的 `define` 写项。 */
export function registryContract<IS extends z.ZodType, OS extends z.ZodType, C = undefined, M = undefined>(
  contract: RegistryContract<IS, OS, C, M>,
): RegistryContractHandle<IS, OS, C, M> {
  const problems = kindProblems(contract.kind);
  if (contract.examples.length === 0) problems.push("contract has no examples");
  if (problems.length > 0) throw new RegistryDefinitionError(String(contract.kind), problems);
  const loose = contract as unknown as RegistryContract<z.ZodType, z.ZodType, unknown, unknown>;
  const define = (info: DefineInfo<M>, fn: EntryFn<z.output<IS>, z.output<OS>, C>) => {
    const raw = info as { key: string; version: number; title: string; meta?: M };
    const found = infoProblems(raw, contract.meta as z.ZodType | undefined);
    if (typeof fn !== "function") found.push("has no function");
    if (found.length > 0)
      throw new RegistryDefinitionError(
        contract.kind,
        found.map((p) => `entry ${String(raw.key)}: ${p}`),
      );
    const identity = `${contract.kind}/${raw.key}@${raw.version}`;
    const call = (...args: unknown[]) => invoke(identity, loose, fn as (...a: unknown[]) => unknown, args);
    Object.defineProperties(call, {
      key: { value: raw.key, enumerable: true },
      version: { value: raw.version, enumerable: true },
      title: { value: raw.title, enumerable: true },
      meta: { value: raw.meta === undefined ? undefined : Object.freeze(raw.meta), enumerable: true },
      [OWNER]: { value: handle },
    });
    return Object.freeze(call) as unknown as Entry<z.output<IS>, z.output<OS>, C, M>;
  };
  const handle: RegistryContractHandle<IS, OS, C, M> = Object.freeze({ ...contract, define });
  return handle;
}

/** 造一张表：项都出自同一份合同。 */
export function defineRegistry<IS extends z.ZodType, OS extends z.ZodType, C, M>(spec: {
  readonly title: string;
  readonly contract: RegistryContractHandle<IS, OS, C, M>;
  readonly entries: readonly Entry<z.output<IS>, z.output<OS>, C, M>[];
}): Registry<IS, OS, C, M> {
  type E = Entry<z.output<IS>, z.output<OS>, C, M>;
  const { kind } = spec.contract;
  const problems: string[] = [];
  if (typeof spec.title !== "string" || spec.title.trim() === "") problems.push("has no title");
  if (spec.entries.length === 0) problems.push("has no entries");
  const seen = new Set<string>();
  for (const entry of spec.entries) {
    if ((entry as unknown as { [OWNER]?: unknown })[OWNER] !== spec.contract)
      problems.push(`entry ${String(entry.key)}: is not defined by this contract`);
    if (seen.has(entry.key)) problems.push(`entry ${entry.key}: registered twice`);
    seen.add(entry.key);
  }
  if (problems.length > 0) throw new RegistryDefinitionError(kind, problems);
  const entries = Object.freeze([...spec.entries]);
  const byKey = new Map<string, E>(entries.map((e) => [e.key, e]));
  const keys = Object.freeze(entries.map((e) => e.key));
  const get = (key: string): E => {
    const entry = byKey.get(key);
    if (entry === undefined) throw new RangeError(`${kind} ${key} is not registered (registered: ${keys.join(", ")})`);
    return entry;
  };
  return Object.freeze({
    [MARK]: true as const,
    kind,
    title: spec.title,
    contract: spec.contract,
    entries,
    keys,
    has: (key: string) => byKey.has(key),
    get,
    ref: (key: string, version?: number) => `${kind}/${key}@${version ?? get(key).version}`,
    choice: () => choice(Object.fromEntries(entries.map((e) => [e.key, e.title]))),
    enumValues: () => entries.map((e) => ({ value: e.key, title: e.title })),
  });
}
