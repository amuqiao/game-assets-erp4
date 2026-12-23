// 规则核心是零依赖子包（B2-0002 §6）：`src/shared/core/` 里的文件只许引用本目录内的文件，不引用 ERP4 的其他代码、
// npm 包或 Node 内建；Pixel Bus 游戏与 Cocos 原样使用这一目录。
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { expect, test } from "vitest";

const CORE = resolve(import.meta.dirname, "../../src/shared/core");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return e.name.endsWith(".ts") ? [path] : [];
  });
}

test("core imports only files inside core", () => {
  const outside: string[] = [];
  for (const file of sources(CORE)) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)) {
      const spec = m[1] as string;
      const target = spec.startsWith(".") ? resolve(dirname(file), spec) : null;
      if (target === null || relative(CORE, target).startsWith("..")) {
        outside.push(`${relative(CORE, file)} -> ${spec}`);
      }
    }
  }
  expect(outside).toEqual([]);
});
