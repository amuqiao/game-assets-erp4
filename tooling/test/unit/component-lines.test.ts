// 行数门禁（AGENTS 第 11 条）：ADR-0032 §2 自写部件白名单表里的每个部件，文件行数不超过表中「行数上限」。
// 表是唯一出处，测试里不写部件、数量与上限：位置写到文件（`components/report/chart-option.ts`）就量那个文件；写到目录时，
// 量目录里以部件名的 kebab-case 开头的文件（`ConditionBuilder` → `condition-builder.tsx` 与拆出的
// `condition-builder-*.tsx`），每个文件各守上限。登记了还没写的部件没有文件可量；但若别处已导出同名部件（文件名对不上），
// 用例失败，防止漏量。
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const path = (relative: string) => fileURLToPath(new URL(`../../../${relative}`, import.meta.url));
const read = (relative: string) => readFileSync(path(relative), "utf8");

const ADR = "docs/adr/0032-page-paradigm-and-components.md";
const WEB_SRC = "apps/web/src/";

interface Widget {
  readonly name: string;
  readonly location: string;
  readonly limit: number;
}

/** 表格一行的单元格。 */
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => cell.trim());

/** 白名单表：「**自写部件白名单**」之后的第一张表。 */
function whitelist(text: string): Widget[] {
  const start = text.indexOf("**自写部件白名单**");
  if (start < 0) throw new Error(`${ADR} has no whitelist table`);
  const lines = text.slice(start).split("\n").slice(1);
  const rest = lines.slice(lines.findIndex((line) => line.startsWith("|")));
  const end = rest.findIndex((line) => !line.startsWith("|"));
  const table = end < 0 ? rest : rest.slice(0, end);
  const header = cells(table[0] as string);
  const column = (title: string) => {
    const index = header.indexOf(title);
    if (index < 0) throw new Error(`${ADR} whitelist has no column "${title}"`);
    return index;
  };
  const [nameAt, locationAt, limitAt] = [column("部件"), column("位置"), column("行数上限")];
  return table.slice(2).map((line) => {
    const row = cells(line);
    const name = /`([^`]+)`/.exec(row[nameAt] ?? "")?.[1];
    const location = /`([^`]+)`/.exec(row[locationAt] ?? "")?.[1];
    const limit = Number(row[limitAt]);
    if (name === undefined || location === undefined || !Number.isInteger(limit))
      throw new Error(`${ADR} whitelist row is malformed: ${line}`);
    return { name, location, limit };
  });
}

const kebab = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();

/** 部件对应的已有文件（相对 apps/web/src）。 */
function filesOf({ name, location }: Widget): string[] {
  if (!existsSync(path(`${WEB_SRC}${location}`))) return [];
  if (/\.tsx?$/.test(location)) return [location];
  const stem = kebab(name);
  return readdirSync(path(`${WEB_SRC}${location}`))
    .filter((file) => /\.tsx?$/.test(file) && (file.startsWith(`${stem}.`) || file.startsWith(`${stem}-`)))
    .map((file) => `${location}${file}`);
}

/** apps/web/src 下导出了这个名字的源文件。 */
function exportersOf(name: string): string[] {
  const declared = new RegExp(`export (function|const|class) ${name}\\b`);
  const files = readdirSync(path(WEB_SRC), { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
  return files.filter((file) => declared.test(read(join(WEB_SRC, file))));
}

const lineCount = (text: string) => text.split("\n").length - (text.endsWith("\n") ? 1 : 0);

describe("ADR-0032 whitelisted widgets stay within their line limits", () => {
  const widgets = whitelist(read(ADR));

  test("the whitelist table parses", () => {
    expect(widgets.length).toBeGreaterThan(0);
  });

  test.each(widgets.map((widget) => [widget.name, widget] as const))("%s", (_, widget) => {
    const files = filesOf(widget);
    if (files.length === 0)
      expect(exportersOf(widget.name), `${widget.name} is exported from a file not matching its location`).toEqual([]);
    for (const file of files)
      expect(lineCount(read(`${WEB_SRC}${file}`)), `${file} exceeds ${widget.limit} lines`).toBeLessThanOrEqual(
        widget.limit,
      );
  });
});
