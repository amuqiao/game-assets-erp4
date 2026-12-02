// 命令索引 docs/guides/commands.md 与命令的实际来源一致（ADR-0038 §5）：只比名字，不比说明文字。
// 来源：根 package.json 的 scripts（豁免 prepare）、run.sh 的 ACTIONS 数组与 case 分支、CLI 导出的命令表。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { COMMANDS } from "@erp4/cli/commands";
import { describe, expect, test } from "vitest";
import { FAST_LAYERS, PERF_LAYERS, projectArgs } from "../../test-layers.ts";

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), "utf8");

/** 索引第 `section` 节（`## N.` 标题到下一个二级标题）里表格第一列的行内代码：`pnpm lint`、`./run.sh up`、`erp4 job wait`。 */
function indexed(section: number, prefix: string): string[] {
  const text = read("docs/guides/commands.md");
  const start = text.indexOf(`\n## ${section}.`);
  const end = text.indexOf("\n## ", start + 1);
  expect(start, `docs/guides/commands.md 缺第 ${section} 节`).toBeGreaterThan(-1);
  const body = text.slice(start, end === -1 ? undefined : end);
  const cell = new RegExp(`^\\| \`${prefix.replace(/[./]/g, "\\$&")} ([^\`]+)\``, "gm");
  return [...body.matchAll(cell)].map((match) => match[1] as string);
}

const sorted = (names: string[]) => [...names].sort();

describe("docs/guides/commands.md", () => {
  test("pnpm 脚本 == 根 package.json 的 scripts（只豁免 prepare）", () => {
    const scripts = Object.keys((JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts);
    expect(sorted(indexed(2, "pnpm"))).toEqual(sorted(scripts.filter((name) => name !== "prepare")));
  });

  // 层列表只有一个出处（tooling/test-layers.ts）：脚本里写死的 `--project` 与常量比对（ADR-0037 §5）。
  test("test、test:affected、verify 脚本的 --project 列表 == 快层常量，perf 脚本经 perf.ts 取 perf 层", () => {
    const scripts = (JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts;
    const projects = (name: string) =>
      [...(scripts[name] ?? "").matchAll(/--project (\w+)/g)].map((match) => match[1] as string);
    for (const name of ["test", "test:affected", "verify"])
      expect(sorted(projects(name)), name).toEqual(sorted([...FAST_LAYERS]));
    expect(scripts["verify:full"]).toBe("node tooling/verify-full.ts");
    expect(scripts.perf).toBe("node tooling/perf.ts");
    expect(projectArgs(PERF_LAYERS)).toEqual(["--project", "perf"]);
    const lefthook = read("lefthook.yml");
    expect(sorted([...lefthook.matchAll(/--project (\w+)/g)].map((match) => match[1] as string))).toEqual(
      sorted([...FAST_LAYERS]),
    );
  });

  test("run.sh 的 ACTIONS 与 case 分支 == 索引", () => {
    const script = read("run.sh");
    const actions = /^ACTIONS=\(\n([\s\S]*?)\n\)$/m.exec(script)?.[1] ?? "";
    const declared = [...actions.matchAll(/^ {2}"([^@"]+)@/gm)].map((match) => match[1] as string);
    const body = /^case "\$command" in\n([\s\S]*?)^esac$/m.exec(script)?.[1] ?? "";
    const branches = [...body.matchAll(/^ {2}(\S[^)\n]*)\)/gm)]
      .flatMap((match) => (match[1] as string).split("|").map((label) => label.trim()))
      .filter((label) => label !== "" && label !== "*" && label !== '""' && !label.startsWith("-"));
    expect(declared.length).toBeGreaterThan(0);
    expect(sorted(branches)).toEqual(sorted(declared));
    expect(sorted(indexed(3, "./run.sh"))).toEqual(sorted(declared));
  });

  test("CLI 命令表 COMMANDS == 索引", () => {
    expect(sorted(indexed(4, "erp4"))).toEqual(sorted(COMMANDS.map((command) => command.name)));
  });
});
