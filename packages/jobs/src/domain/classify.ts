// 失败分类（ADR-0014 §5）：按错误的**来源**归类，不按异常类型猜。
//  - 基础设施：ctx 的能力与线程池抛出的错误，在引擎边界打上 `InfrastructureError` 标记；另有兜底判别
//    `isInfrastructureError`，移植自 DBOS 5.7 的 `retriablePostgresException`（system_database.js），沿 cause、
//    AggregateError.errors 与 { error } 递归；它同时是 DBOS 步骤与引擎内部步骤的「瞬时错误重试」判据。
//  - 任务代码：线程里抛出的错误被序列化后重建为 `TaskCodeError`（线程边界丢失类与自定义属性）。
//  - 程序错误：来自 Job 代码、既非基础设施又属于确定性程序缺陷的错误 → JOB_EXECUTION_ERROR，不可重试。
import { isAppError } from "@erp4/platform";
import { RegistryContractError } from "@erp4/sdk";
import { ZodError } from "zod";

/** 基础设施错误：重试可能成功（连接、存储、线程池）。`cause` 保留原错误供日志。 */
export class InfrastructureError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "InfrastructureError";
  }
}

/** 线程池里任务代码抛出的错误，按线程里序列化的 `{ name, message, code? }` 重建。 */
export class TaskCodeError extends Error {
  readonly code: string | undefined;

  constructor(name: string, message: string, code?: string) {
    super(message);
    this.name = name;
    this.code = code;
  }
}

// PostgreSQL SQLSTATE：08 连接异常、53 资源不足、57 操作员干预；另 40003、25P03、40P01 与 40001（序列化失败，
// 回滚后重跑安全，DBOS 的表里没有，这里的事务都可能撞上）。57014（query_canceled）不重试：重试会撤销取消。
const RETRY_SQLSTATE_PREFIXES = new Set(["08", "53", "57"]);
const RETRY_SQLSTATES = new Set(["40001", "40003", "25P03", "40P01"]);
// Node 系统调用级的瞬时网络错误码。
const RETRY_NODE_ERRNOS = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ETIMEDOUT",
  "ECONNABORTED",
  "EAI_AGAIN",
]);

const isPgCode = (code: unknown): code is string => typeof code === "string" && code.length === 5;

function sqlStateRetryable(sqlstate: string): boolean {
  if (RETRY_SQLSTATES.has(sqlstate)) return true;
  if (sqlstate === "57014") return false;
  return RETRY_SQLSTATE_PREFIXES.has(sqlstate.slice(0, 2));
}

function messageRetryable(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    text.includes("ECONNREFUSED") ||
    text.includes("ECONNRESET") ||
    lower.includes("connection timeout") ||
    lower.includes("server closed the connection") ||
    lower.includes("connection terminated unexpectedly") ||
    lower.includes("client has encountered a connection error") ||
    lower.includes("timeout exceeded when trying to connect") ||
    lower.includes("could not connect to server") ||
    // undici 的网络失败（`TypeError: fetch failed`）本身不带码，码在 cause 里；这里再认一次顶层消息。
    lower === "fetch failed"
  );
}

/** 错误本身与沿 `errors`、`cause`、`error` 能到达的所有错误（AggregateError、包装库），每个只访问一次。 */
function* unwrap(error: unknown): Generator<unknown> {
  const queue: unknown[] = [error];
  const seen = new Set<unknown>();
  while (queue.length > 0) {
    const current = queue.shift();
    if (typeof current === "object" && current !== null) {
      if (seen.has(current)) continue;
      seen.add(current);
      const node = current as { errors?: unknown; cause?: unknown; error?: unknown };
      if (Array.isArray(node.errors)) queue.push(...(node.errors as unknown[]));
      if (node.cause) queue.push(node.cause);
      if (node.error) queue.push(node.error);
    }
    yield current;
  }
}

/**
 * 兜底判别：错误（或它的 cause 链）带 5 位 SQLSTATE、Node 系统错误码、已知断连消息，或是对象存储与 `AbortSignal.timeout`
 * 的 `TimeoutError`，就是基础设施错误。已打标记的 `InfrastructureError` 同样为真。
 */
export function isInfrastructureError(error: unknown): boolean {
  for (const e of unwrap(error)) {
    if (e instanceof InfrastructureError) return true;
    const node = e as { code?: unknown; name?: unknown; stack?: unknown; message?: unknown };
    if (typeof e === "object" && e !== null) {
      if (isPgCode(node.code) && sqlStateRetryable(node.code)) return true;
      if (typeof node.code === "string" && RETRY_NODE_ERRNOS.has(node.code)) return true;
      if (node.name === "TimeoutError") return true;
    }
    if (e instanceof Error) {
      if (e.stack !== undefined && messageRetryable(e.stack)) return true;
      if (messageRetryable(e.message)) return true;
    } else if (messageRetryable(String(e))) return true;
  }
  return false;
}

/** 程序错误的名字：确定性代码同样输入必然同样失败的那几类（线程里重建的错误只剩名字）。 */
const PROGRAM_ERROR_NAMES = new Set([
  "Error",
  "ZodError",
  "TypeError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "RegistryContractError",
]);

/**
 * Job 代码里抛出的程序错误：`ZodError`、无 `cause` 的 `TypeError`、`RangeError`、`ReferenceError`、`SyntaxError`、
 * 登记表策略交付不合合同的 `RegistryContractError`（ADR-0027 §9）、构造器恰为 `Error` 的普通错误；线程里重建的
 * `TaskCodeError` 按名字判。调用方先排除基础设施错误与 `AppError`。
 */
export function isProgramError(error: unknown): boolean {
  if (error instanceof TaskCodeError) return PROGRAM_ERROR_NAMES.has(error.name);
  if (error instanceof ZodError || error instanceof RegistryContractError) return true;
  if (error instanceof TypeError) return error.cause === undefined;
  return (
    error instanceof RangeError ||
    error instanceof ReferenceError ||
    error instanceof SyntaxError ||
    (error instanceof Error && error.constructor === Error)
  );
}

/**
 * 在 ctx 能力的边界打标记：能力里抛出的错误（数据库、对象存储、读输入与证据……）一律是基础设施错误，除非是
 * 业务错误（`isBusiness`：`AppError` 之类）或中止（`isPassThrough`）。能力的返回值原样返回。
 */
export async function asInfrastructure<T>(
  work: () => Promise<T>,
  passThrough: (error: unknown) => boolean,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof InfrastructureError || passThrough(error)) throw error;
    throw new InfrastructureError(error);
  }
}

/** 模块里 ctx 能力的实现（读输入、读证据）：除业务错误（`AppError`）外抛出的都是基础设施错误。 */
export function infrastructureCall<T>(work: () => Promise<T>): Promise<T> {
  return asInfrastructure(work, isAppError);
}

/** 诊断文本：「名称: 消息」，截断到 500 字符。 */
export function diagnosticOf(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return text.length <= 500 ? text : `${text.slice(0, 497)}...`;
}

/** zod issues 的「路径: 消息」，以「；」连接，截断到 500 字符；根路径写 `(root)`。 */
export function issuesDetail(error: ZodError): string {
  const text = error.issues
    .map((issue) => `${issue.path.length === 0 ? "(root)" : issue.path.map(String).join(".")}: ${issue.message}`)
    .join("；");
  return text.length <= 500 ? text : `${text.slice(0, 497)}...`;
}
