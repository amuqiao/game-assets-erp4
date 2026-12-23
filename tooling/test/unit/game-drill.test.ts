import { integrationSteps, nextSteps } from "@erp4/cli/new-game";
import { expect, test } from "vitest";
import { addServerDependency, registerInHost } from "../../drill/edits.ts";

const HOST = [
  'import { exampleGame } from "@erp4/game-example/module";',
  'import { spaceCatsGame } from "@erp4/game-space-cats/module";',
  'import { jobsModule } from "@erp4/jobs";',
  "",
  "export const GAMES: readonly GameDeclaration[] = [exampleGame, spaceCatsGame];",
  "",
].join("\n");

test("registerInHost 按模块路径序插入 import 并追加到 GAMES", () => {
  const out = registerInHost(HOST, "drillDemoGame", "@erp4/game-drill-demo/module");
  expect(out.split("\n").slice(0, 4)).toEqual([
    'import { drillDemoGame } from "@erp4/game-drill-demo/module";',
    'import { exampleGame } from "@erp4/game-example/module";',
    'import { spaceCatsGame } from "@erp4/game-space-cats/module";',
    'import { jobsModule } from "@erp4/jobs";',
  ]);
  expect(out).toContain("= [exampleGame, spaceCatsGame, drillDemoGame];");
});

test("registerInHost 排在最后时接在最后一条 import 之后；写法对不上直接抛错", () => {
  const out = registerInHost(HOST, "zGame", "@erp4/zzz");
  expect(out.split("\n")[3]).toBe('import { zGame } from "@erp4/zzz";');
  expect(() => registerInHost("export const X = 1;\n", "a", "b")).toThrow("no single-line imports");
  expect(() => registerInHost('import { a } from "a";\n', "b", "b")).toThrow("GAMES");
});

test("addServerDependency 保持字母序，重复加入抛错", () => {
  const json = JSON.stringify({ dependencies: { "@erp4/b": "1", "@erp4/d": "1" } });
  const out = JSON.parse(addServerDependency(json, "@erp4/c", "workspace:*")) as { dependencies: object };
  expect(Object.keys(out.dependencies)).toEqual(["@erp4/b", "@erp4/c", "@erp4/d"]);
  expect(() => addServerDependency(json, "@erp4/b", "1")).toThrow("already depends");
});

test("接入步骤是一份数据：打印文本逐条对应，演练动作都有具体内容", () => {
  const steps = integrationSteps("drill-demo");
  expect(nextSteps("drill-demo")).toEqual(steps.map((step, index) => `${index + 1}. ${step.text}`));
  const kinds = steps.map((step) => step.action.kind);
  expect(kinds).toContain("server-dependency");
  expect(kinds).toContain("host-register");
  expect(steps.find((step) => step.action.kind === "host-register")?.action).toMatchObject({
    identifier: "drillDemoGame",
    specifier: "@erp4/game-drill-demo/module",
  });
});
