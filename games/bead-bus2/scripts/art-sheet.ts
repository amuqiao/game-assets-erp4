// 拼对照图（游戏专属脚本，ADR-0038 §1）：每个位置参数是一行，行内用逗号分隔若干格；一格是 PNG 文件路径或件 id
// （从 api 下载内容），`-` 留白。
//
// 用法（在仓库根）：
//   pnpm --filter @erp4/game-bead-bus2 art:sheet --out <sheet.png> <id或路径,...> [<id或路径,...>]... [--scale 6]
// 相对路径相对游戏目录（pnpm --filter 的工作目录）。
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { itemContent } from "./api.ts";
import { contactSheet } from "./sheet.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { out: { type: "string" }, scale: { type: "string", default: "6" } },
});
if (values.out === undefined || positionals.length === 0)
  throw new Error("usage: art:sheet --out <sheet.png> <cell,cell,...>... [--scale n]");

const cell = async (ref: string) =>
  ref === "-" ? null : existsSync(ref) ? new Uint8Array(readFileSync(ref)) : await itemContent(ref);
const rows = [];
for (const row of positionals) rows.push(await Promise.all(row.split(",").map((ref) => cell(ref.trim()))));
const file = resolve(values.out);
writeFileSync(file, contactSheet(rows, Number(values.scale)));
console.log(`sheet: ${file}`);
