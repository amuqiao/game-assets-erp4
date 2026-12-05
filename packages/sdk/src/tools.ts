// 工具（ADR-0027 §8）：游戏声明的同步纯函数，字段对齐 MCP 工具规范（name / title / description / inputSchema /
// outputSchema）。平台经 G10 列出、G11 调用，CLI 用通用的 `erp4 api`，agent 经 `erp4 mcp`；游戏自己的代码调用算法函数，
// 不调用工具声明。入参与出参只是纯 JSON 数据，不含引用（`x-ref`），工具不碰数据库与网络。
// `invokeTool` 是调用语义的唯一实现：G11 与 `describeToolContract` 共用。
import type { z } from "zod";

export interface ToolDeclaration<I extends z.ZodObject, O extends z.ZodObject> {
  /** snake_case，游戏内唯一；对外名为 `<游戏 id>_<name>`（`toolExternalName`）。 */
  readonly name: string;
  /** 给人看的中文名。 */
  readonly title: string;
  /** 给人和 agent 看：算什么、入参含义、出参怎么解读。 */
  readonly description: string;
  /** 入参（strict 对象，装配校验）。 */
  readonly input: I;
  /** 出参（strict 对象，装配校验）；`run` 的返回值按它解析后才交给调用方。 */
  readonly output: O;
  /** 同入参同出参；不得用 `Math.random`、`Date.now`，需要随机写成入参里的种子。 */
  run(input: z.output<I>): z.input<O>;
  /**
   * 示例入参，至少一个：`describeToolContract(game)` 逐个执行（跑通、合出参、同入参同结果）。写在声明里，删掉工具时
   * 测试不用跟着改。
   */
  readonly examples: readonly [z.input<I>, ...z.input<I>[]];
}

export type AnyToolDeclaration = ToolDeclaration<z.ZodObject, z.ZodObject>;

export function defineTool<I extends z.ZodObject, O extends z.ZodObject>(
  declaration: ToolDeclaration<I, O>,
): ToolDeclaration<I, O> {
  return declaration;
}

/**
 * 对外名的长度上限：MCP 客户端常见的工具名上限 64，减去 `mcp__erp4__` 前缀（11）再留余量。游戏 id 是 kebab-case、
 * 工具名是 snake_case，所以对外名在第一个 `_` 处能无歧义地拆开。
 */
export const TOOL_EXTERNAL_NAME_MAX = 50;

export function toolExternalName(gameId: string, toolName: string): string {
  return `${gameId}_${toolName}`;
}

export type ToolInvocation =
  | { readonly kind: "OK"; readonly output: Record<string, unknown> }
  | { readonly kind: "INPUT_INVALID"; readonly issues: readonly z.core.$ZodIssue[] }
  | { readonly kind: "FAILED"; readonly error: unknown }
  | { readonly kind: "OUTPUT_INVALID"; readonly issues: readonly z.core.$ZodIssue[] };

/** 调用一次工具：入参按 `input` 解析 → `run` → 结果按 `output` 解析。不抛错，三种失败各自返回。 */
export function invokeTool(tool: AnyToolDeclaration, input: unknown): ToolInvocation {
  const parsed = tool.input.safeParse(input);
  if (!parsed.success) return { kind: "INPUT_INVALID", issues: parsed.error.issues };
  let raw: unknown;
  try {
    raw = tool.run(parsed.data);
  } catch (error) {
    return { kind: "FAILED", error };
  }
  const output = tool.output.safeParse(raw);
  if (!output.success) return { kind: "OUTPUT_INVALID", issues: output.error.issues };
  return { kind: "OK", output: output.data as Record<string, unknown> };
}
