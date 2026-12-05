// G10–G11（ADR-0040 §2.1，ADR-0027 §8）：列出游戏声明的工具、调用一个工具。工具是同步纯函数，不开事务、不写库、
// 不审计；调用语义（入参解析 → run → 出参解析）只在 SDK 的 `invokeTool` 一处实现，这里只把三种失败映射成 problem。
// 工具的 JSON Schema 在装配后算一次（注册表已冻结），每次列出不再重算。
import {
  AppError,
  type FrozenRegistry,
  fieldErrorsFromZod,
  type Logger,
  type Page,
  type PageQuery,
} from "@erp4/platform";
import { type AnyToolDeclaration, invokeTool, jsonSchemaOf } from "@erp4/sdk";
import { pageOfAll, requireGame } from "./queries.ts";
import type { ToolResultView, ToolView } from "./views.ts";

/** 每个游戏的工具声明与它的对外表示，按声明顺序。 */
export interface ToolCatalog {
  readonly registry: FrozenRegistry;
  readonly views: ReadonlyMap<string, readonly ToolView[]>;
}

function toolView(tool: AnyToolDeclaration): ToolView {
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    input_schema: jsonSchemaOf(tool.input, "input"),
    output_schema: jsonSchemaOf(tool.output, "output"),
  };
}

export function toolCatalog(registry: FrozenRegistry): ToolCatalog {
  return { registry, views: new Map(registry.games.map((g) => [g.id, (g.tools ?? []).map(toolView)])) };
}

export function listTools(catalog: ToolCatalog, gameId: string, query: PageQuery): Page<ToolView> {
  const game = requireGame(catalog.registry, gameId);
  return pageOfAll(catalog.views.get(game.id) ?? [], query);
}

const issuePaths = (issues: readonly { readonly path: readonly PropertyKey[] }[]) =>
  issues.map((i) => (i.path.length === 0 ? "(root)" : i.path.map(String).join("/"))).join(", ");

export function callTool(
  deps: { readonly tools: ToolCatalog; readonly logger: Logger },
  gameId: string,
  toolName: string,
  input: Record<string, unknown>,
): ToolResultView {
  const game = requireGame(deps.tools.registry, gameId);
  const tool = (game.tools ?? []).find((t) => t.name === toolName);
  if (tool === undefined) throw new AppError("TOOL_NOT_FOUND", { detail: `${gameId}/${toolName}` });
  const started = performance.now();
  const result = invokeTool(tool, input);
  const log = {
    event: "games.tool_called",
    game_id: gameId,
    tool: toolName,
    outcome: result.kind,
    duration_ms: Math.round(performance.now() - started),
  };
  switch (result.kind) {
    case "OK":
      deps.logger.info(log, "tool called");
      return { output: result.output };
    case "INPUT_INVALID":
      deps.logger.info(log, "tool input rejected");
      throw new AppError("VALIDATION_FAILED", { errors: fieldErrorsFromZod(result.issues, input, ["input"]) });
    case "FAILED": {
      // 工具对合法入参抛错是程序错误：堆栈进日志，problem 只带错误名与消息。
      const error = result.error;
      deps.logger.error({ ...log, err: error }, "tool threw");
      throw new AppError("TOOL_FAILED", {
        detail: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      });
    }
    case "OUTPUT_INVALID": {
      const detail = issuePaths(result.issues);
      deps.logger.error({ ...log, detail }, "tool output does not fit its schema");
      throw new AppError("TOOL_OUTPUT_INVALID", { detail });
    }
  }
}
