// 登记表（ADR-0027 §9）：游戏声明里的一栏 `registries`，装游戏的可替换实现。固定两层——表（`kind`）→ 项（`key`），
// 身份 `kind/key@版本`（跨游戏再加游戏前缀）。平台只校验、列出，选用由游戏的 Job 骨架按名进行。
// 两个工厂造表：`defineRegistry`（数据模板：数据、工厂对象、热路径里的小判断）与 `defineStrategyRegistry`（策略模板：
// 交付一份数据的函数，统一入口每次校验交付与约束）。工厂不是层、不进身份；表构造时一次校验全部项，构造后冻结，并带
// 平台标记，装配时据此认出是工厂造的表。
import type { z } from "zod";
import { choice } from "./choice.ts";
import { isGameFailure } from "./errors.ts";

/** `kind` 与 `key` 的长度上限。 */
export const REGISTRY_NAME_MAX = 40;
const SNAKE = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;
const MARK: unique symbol = Symbol.for("erp4.registry");

/** 每一项都有的字段。 */
export interface RegistryEntry {
  readonly key: string;
  /** 正整数；同输入同种子可能给出不同输出即 +1。 */
  readonly version: number;
  /** 中文名（报告、参数选项与属性枚举用）。 */
  readonly title: string;
}

export type RegistryTemplate = "DATA" | "STRATEGY";

/** 一张表。`refs` 声明项的哪些字段引用别的表的 key（字段值为 key 或 key 数组），装配时统一检查。 */
export interface Registry<T extends RegistryEntry> {
  readonly [MARK]: true;
  readonly kind: string;
  readonly title: string;
  readonly template: RegistryTemplate;
  /** 登记顺序（列表展示与平局按它）。 */
  readonly entries: readonly T[];
  readonly keys: readonly string[];
  readonly refs: Readonly<Record<string, string>>;
  has(key: string): boolean;
  /** 按名取出；未登记即抛 RangeError 并列出已登记的名。 */
  get(key: string): T;
  /** 文本身份 `kind/key@版本`（报告、日志与测试名用）；`version` 缺省取当前版本，记录过的版本（如凭证据重放）显式传入。 */
  ref(key: string, version?: number): string;
  /** Job 参数用的带中文名的选项（`choice`）。 */
  choice(): ReturnType<typeof choice<Record<string, string>>>;
  /** 属性 ENUM 的 `enum_values`。 */
  enumValues(): { value: string; title: string }[];
}

export type AnyRegistry = Registry<RegistryEntry>;

/** 是不是工厂造的表（装配校验用）。 */
export function isRegistry(value: unknown): value is AnyRegistry {
  return typeof value === "object" && value !== null && (value as { [MARK]?: unknown })[MARK] === true;
}

/** 表构造时发现的问题（一次报全）；是程序缺陷，在导入时抛出。 */
export class RegistryDefinitionError extends Error {
  readonly problems: readonly string[];

  constructor(kind: string, problems: readonly string[]) {
    super(`registry ${kind}: ${problems.join("; ")}`);
    this.name = "RegistryDefinitionError";
    this.problems = problems;
  }
}

interface TableSpec<T extends RegistryEntry> {
  readonly kind: string;
  readonly title: string;
  /** 项必须声明的字段（只取它声明的键来解析，结果只用于报错）；函数字段写 `z.custom((v) => typeof v === "function")`。 */
  readonly meta?: z.ZodObject;
  readonly refs?: Readonly<Record<string, string>>;
  readonly entries: readonly T[];
}

function nameProblems(what: string, name: unknown): string[] {
  if (typeof name !== "string" || !SNAKE.test(name)) return [`${what} ${String(name)} must be snake_case`];
  if (name.length > REGISTRY_NAME_MAX) return [`${what} ${name} is longer than ${REGISTRY_NAME_MAX} characters`];
  return [];
}

function entryProblems(entry: RegistryEntry, meta: z.ZodObject | undefined): string[] {
  const at = `entry ${String(entry.key)}`;
  const problems = nameProblems("key", entry.key).map((p) => `${at}: ${p}`);
  if (!Number.isSafeInteger(entry.version) || entry.version < 1)
    problems.push(`${at}: version ${String(entry.version)} must be a positive integer`);
  if (typeof entry.title !== "string" || entry.title.trim() === "") problems.push(`${at}: has no title`);
  if (meta !== undefined) {
    const record = entry as unknown as Record<string, unknown>;
    const picked = Object.fromEntries(Object.keys(meta.shape).map((k) => [k, record[k]]));
    const parsed = meta.safeParse(picked);
    if (!parsed.success)
      for (const issue of parsed.error.issues)
        problems.push(`${at}: ${issue.path.join(".") || "(meta)"} ${issue.message}`);
  }
  return problems;
}

function table<T extends RegistryEntry>(spec: TableSpec<T>, template: RegistryTemplate): Registry<T> {
  const problems = [...nameProblems("kind", spec.kind)];
  if (typeof spec.title !== "string" || spec.title.trim() === "") problems.push("has no title");
  if (spec.entries.length === 0) problems.push("has no entries");
  const byKey = new Map<string, T>();
  for (const entry of spec.entries) {
    problems.push(...entryProblems(entry, spec.meta));
    if (byKey.has(entry.key)) problems.push(`entry ${entry.key}: registered twice`);
    byKey.set(entry.key, entry);
  }
  for (const [field, kind] of Object.entries(spec.refs ?? {})) {
    problems.push(...nameProblems(`refs.${field} kind`, kind));
    if (spec.meta !== undefined && !(field in spec.meta.shape)) problems.push(`refs.${field} is not a meta field`);
  }
  if (problems.length > 0) throw new RegistryDefinitionError(spec.kind, problems);
  const keys = Object.freeze(spec.entries.map((e) => e.key));
  const get = (key: string): T => {
    const entry = byKey.get(key);
    if (entry === undefined)
      throw new RangeError(`${spec.kind} ${key} is not registered (registered: ${keys.join(", ")})`);
    return entry;
  };
  const registry = {
    [MARK]: true as const,
    kind: spec.kind,
    title: spec.title,
    template,
    entries: Object.freeze([...spec.entries]),
    keys,
    refs: Object.freeze({ ...(spec.refs ?? {}) }),
    has: (key: string) => byKey.has(key),
    get,
    ref: (key: string, version?: number) => `${spec.kind}/${key}@${version ?? get(key).version}`,
    choice: () => choice(Object.fromEntries(spec.entries.map((e) => [e.key, e.title]))),
    enumValues: () => spec.entries.map((e) => ({ value: e.key, title: e.title })),
  };
  return Object.freeze(registry) as Registry<T>;
}

/** 数据模板：项是数据对象、工厂对象或热路径里的小判断。 */
export function defineRegistry<T extends RegistryEntry>(spec: TableSpec<T>): Registry<T> {
  return table(spec, "DATA");
}

// ─── 策略模板 ───

/** 策略交付不合合同：项自身抛错、交付不合格式、违反约束。是程序缺陷，引擎归为 `JOB_EXECUTION_ERROR`。 */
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

/** 一项策略：`apply` 收骨架构造的入参与上下文，交付一份数据。 */
export interface StrategyEntry<I, O, C> extends RegistryEntry {
  apply(input: I, ctx: C): O;
}

/** 策略的合同（可被几张表共用）：输入、交付、约束、上下文工厂与示例。 */
export interface StrategyContract<IS extends z.ZodType, OS extends z.ZodType, C> {
  readonly meta?: z.ZodObject;
  readonly input: IS;
  readonly output: OS;
  /** 依赖输入的交付约束，返回违反的条目（英文）；没有违反返回空数组。 */
  readonly invariants?: (input: z.output<IS>, output: z.output<OS>) => readonly string[];
  /** 由种子造上下文（如随机数流）；骨架与合同测试都用它，SDK 不认识上下文的类型。 */
  readonly context: (seed: number) => C;
  /** 合同测试用的入参（按 `input` 解析），至少一份。 */
  readonly examples: readonly [z.input<IS>, ...z.input<IS>[]];
}

export interface StrategyContractHandle<IS extends z.ZodType, OS extends z.ZodType, C>
  extends StrategyContract<IS, OS, C> {
  /** 按合同写一项（只做类型推断）。 */
  define<E extends StrategyEntry<z.output<IS>, z.output<OS>, C>>(entry: E): E;
}

export function strategyContract<IS extends z.ZodType, OS extends z.ZodType, C>(
  contract: StrategyContract<IS, OS, C>,
): StrategyContractHandle<IS, OS, C> {
  return { ...contract, define: (entry) => entry };
}

/** 策略表里取出的一项：原项加统一调用入口 `run`。 */
export type Runnable<E, I, O, C> = E & { run(input: I, ctx: C): O };

export interface StrategyRegistry<
  IS extends z.ZodType,
  OS extends z.ZodType,
  C,
  E extends StrategyEntry<z.output<IS>, z.output<OS>, C>,
> extends Omit<Registry<E>, "get"> {
  readonly contract: StrategyContract<IS, OS, C>;
  get(key: string): Runnable<E, z.output<IS>, z.output<OS>, C>;
}

export type AnyStrategyRegistry = StrategyRegistry<
  z.ZodType,
  z.ZodType,
  unknown,
  StrategyEntry<unknown, unknown, unknown>
>;

/** 统一调用语义（唯一实现）：执行 → 交付按合同解析 → 约束；每次调用都做，失败抛 `RegistryContractError`。 */
function invoke<I, O, C>(
  identity: string,
  contract: StrategyContract<z.ZodType, z.ZodType, C>,
  entry: StrategyEntry<I, O, C>,
  input: I,
  ctx: C,
): O {
  let raw: O;
  try {
    raw = entry.apply(input, ctx);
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
  const output = parsed.data as O;
  const violated = contract.invariants?.(input, output) ?? [];
  if (violated.length > 0) throw new RegistryContractError(identity, "INVARIANT_VIOLATED", violated);
  return output;
}

/** 策略模板：同一合同的几种做法，骨架按名取出、经 `run` 调用。 */
export function defineStrategyRegistry<
  IS extends z.ZodType,
  OS extends z.ZodType,
  C,
  E extends StrategyEntry<z.output<IS>, z.output<OS>, C>,
>(spec: {
  readonly kind: string;
  readonly title: string;
  readonly contract: StrategyContract<IS, OS, C>;
  readonly refs?: Readonly<Record<string, string>>;
  readonly entries: readonly E[];
}): StrategyRegistry<IS, OS, C, E> {
  if (spec.contract.examples.length === 0) throw new RegistryDefinitionError(spec.kind, ["contract has no examples"]);
  const { meta } = spec.contract;
  const base = table(
    {
      kind: spec.kind,
      title: spec.title,
      entries: spec.entries,
      ...(meta === undefined ? {} : { meta }),
      ...(spec.refs === undefined ? {} : { refs: spec.refs }),
    },
    "STRATEGY",
  );
  const runnable = new Map(
    spec.entries.map((entry) => {
      const identity = `${spec.kind}/${entry.key}@${entry.version}`;
      const contract = spec.contract as unknown as StrategyContract<z.ZodType, z.ZodType, C>;
      const run = (input: z.output<IS>, ctx: C) => invoke(identity, contract, entry, input, ctx) as z.output<OS>;
      return [entry.key, Object.freeze({ ...entry, run })];
    }),
  );
  return Object.freeze({
    ...base,
    contract: spec.contract,
    get(key: string) {
      base.get(key);
      return runnable.get(key) as Runnable<E, z.output<IS>, z.output<OS>, C>;
    },
  }) as unknown as StrategyRegistry<IS, OS, C, E>;
}

/** 表是不是策略模板（合同测试用）。 */
export function isStrategyRegistry(value: AnyRegistry | AnyStrategyRegistry): value is AnyStrategyRegistry {
  return value.template === "STRATEGY";
}
