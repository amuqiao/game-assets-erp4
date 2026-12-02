// Job 夹具用的 JSON 规则（ADR-0027 §7）：jsonb 存取（键序重排、JSON 往返）与检查点的「纯 JSON」判定。
import { createHash } from "node:crypto";

const encoder = new TextEncoder();

/** PostgreSQL jsonb 的键序：先比字节长度，再逐字节比较。 */
function jsonbKeyOrder(a: string, b: string): number {
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  if (x.length !== y.length) return x.length - y.length;
  for (let i = 0; i < x.length; i += 1) {
    const d = (x[i] as number) - (y[i] as number);
    if (d !== 0) return d;
  }
  return 0;
}

function reorder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reorder);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort(jsonbKeyOrder)
      .map((key) => [key, reorder((value as Record<string, unknown>)[key])]),
  );
}

/**
 * 值存进 jsonb 再读回的样子：先经 JSON 往返（与 pg 序列化一致，丢掉 undefined 成员），再按 jsonb 规则重排对象键。
 * 注意：JS 把整数样的键（"1"、"10"）永远排在前面，这种键序无法还原，夹具也不模拟。
 */
export function throughJsonb<T>(value: T): T {
  const text = JSON.stringify(value);
  if (text === undefined) throw new Error("A value that JSON cannot represent (undefined) cannot be stored as jsonb");
  return reorder(JSON.parse(text)) as T;
}

/**
 * 检查点（编排步骤与 `compute` 的结果）须是纯 JSON：经 JSON 往返后与原值相同。比 DBOS 的 SuperJSON 严，游戏不该依赖
 * 非 JSON 值（Date、Map、类型化数组、undefined 成员、NaN、-0 ……）。返回第一处不合的位置与原因，合格返回 undefined。
 */
export function pureJsonProblem(value: unknown, path = "$"): string | undefined {
  if (value === null || typeof value === "string" || typeof value === "boolean") return undefined;
  if (typeof value === "number")
    return Number.isFinite(value) && !Object.is(value, -0) ? undefined : `${path}: number ${String(value)}`;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      if (!(i in value)) return `${path}[${i}]: array hole`;
      const found = pureJsonProblem(value[i], `${path}[${i}]`);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (typeof value === "object") {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null)
      return `${path}: ${(value as object).constructor?.name ?? "object"} instance`;
    for (const [key, member] of Object.entries(value)) {
      const found = pureJsonProblem(member, `${path}.${key}`);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  return `${path}: ${typeof value}`;
}

/** 引擎的 `seedOf`：由 Job id 得到 32 位种子（sha256 前 8 位十六进制）。 */
export function seedOfJobId(jobId: string): number {
  return Number.parseInt(createHash("sha256").update(jobId).digest("hex").slice(0, 8), 16);
}
