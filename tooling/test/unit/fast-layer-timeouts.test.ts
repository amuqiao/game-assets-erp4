// Biome grit 插件 `fast-layer-timeouts.grit`（ADR-0037 §1）：在临时目录用真实 biome 跑，快层的用例级超时放宽被拦截，
// 其余写法不误伤。夹具写在这里的字符串里，不落成仓库里的 .test.ts（否则会被插件在真实目录上拦截）。
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));
let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "erp4-grit-"));
  writeFileSync(
    join(dir, "biome.json"),
    JSON.stringify({
      root: true,
      linter: { enabled: true, rules: { preset: "none" } },
      plugins: [join(root, "tooling/biome/fast-layer-timeouts.grit")],
    }),
  );
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** 返回插件报出的行号。 */
function flaggedLines(source: string): number[] {
  const file = join(dir, "case.test.ts");
  writeFileSync(file, source);
  let output = "";
  try {
    output = execFileSync(
      join(root, "node_modules/.bin/biome"),
      ["lint", `--config-path=${dir}`, "--max-diagnostics=50", file],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
  } catch (error) {
    const failed = error as { stdout?: string; stderr?: string };
    output = `${failed.stdout ?? ""}${failed.stderr ?? ""}`;
  }
  return [...output.matchAll(/case\.test\.ts:(\d+):\d+ plugin/g)].map((match) => Number(match[1]));
}

describe("fast-layer-timeouts", () => {
  test("blocks a timeout option and a numeric last argument on tests, suites and hooks", () => {
    const lines = flaggedLines(
      [
        'test("a", { timeout: 1 }, () => {});', // 1
        'test("b", () => {}, 5000);', // 2
        'it("c", async () => {}, 60_000);', // 3
        "beforeAll(() => {}, 120_000);", // 4
        'describe("d", { timeout: 5 }, () => {});', // 5
        'test.each([1])("e", () => {}, 10);', // 6
        'test("f", {', // 7（多行写法，报在调用起始行）
        "  timeout: 9,",
        "}, () => {});", // 9
        "afterEach(() => {}, 50);", // 10
        'test("g", { hookTimeout: 5 }, () => {});', // 11
      ].join("\n"),
    );
    expect(lines).toEqual([1, 2, 3, 4, 5, 6, 7, 10, 11]);
  });

  test("blocks options and limits passed as a variable or a property, however they were declared", () => {
    const lines = flaggedLines(
      [
        "const SLOW = { timeout: 60_000 };", // 1
        'describe("a", SLOW, () => {});', // 2
        'test("b", SLOW, () => {});', // 3
        'it("c", config.slow, () => {});', // 4
        'test("d", () => {}, LIMIT);', // 5
        "beforeAll(() => {}, LIMIT);", // 6
        'test.each([1])("e", SLOW, () => {});', // 7
        "afterEach(() => {}, limits.hook);", // 8
        "test(`t`, SLOW, () => {});", // 9
      ].join("\n"),
    );
    expect(lines).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
  });

  test("leaves ordinary tests, other options and polling timeouts alone", () => {
    const lines = flaggedLines(
      [
        'test("ok", () => {});',
        'test("ok2", { tags: ["x"] }, () => {});',
        "waitFor(() => 1, { timeout: 2000 });",
        "const wait = (ms: number) => ms;",
        "wait(5000);",
        'test.each([[1, 2]])("sum", (a, b) => {});',
        'test("handler", handler);', // 第二个参数是回调
        'describe("suite", suite);',
        'test("fn", async ({ expect }) => {});',
        'test("literal options", { tags: ["x"] }, handler);',
        "beforeAll(setup);",
        "const describe = (a: number, b: number, off: number) => [a, b, off];", // 同名的本地函数
        "describe(a, b, off);",
      ].join("\n"),
    );
    expect(lines).toEqual([]);
  });
});
