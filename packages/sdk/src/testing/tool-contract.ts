// `describeToolContract(game)`（ADR-0027 §8）：按游戏声明的每个工具的 `examples` 生成工具接入测试——经 `invokeTool`
// （与 G11 同一实现）跑通、结果合 `output`、同入参再跑一次结果相同。用例在工具声明里，增删工具不用改测试。
import { describe, expect, test } from "vitest";
import type { GameDeclaration } from "../game.ts";
import { invokeTool, type ToolInvocation } from "../tools.ts";

/** 失败的调用写成一行可读的原因，让断言失败时直接看到是哪一步。 */
function failureOf(result: ToolInvocation): string | null {
  switch (result.kind) {
    case "OK":
      return null;
    case "FAILED":
      return `run threw: ${result.error instanceof Error ? `${result.error.name}: ${result.error.message}` : String(result.error)}`;
    default:
      return `${result.kind}: ${result.issues.map((i) => `${i.path.join("/")} ${i.message}`).join("; ")}`;
  }
}

export function describeToolContract(game: GameDeclaration): void {
  describe(`${game.id} tool contract`, () => {
    for (const tool of game.tools ?? [])
      tool.examples.forEach((input, index) => {
        test(`${tool.name} example ${index + 1}: runs, the output fits the schema, the same input gives the same output`, () => {
          const first = invokeTool(tool, input);
          expect(failureOf(first)).toBeNull();
          expect(invokeTool(tool, input)).toEqual(first);
        });
      });
  });
}
