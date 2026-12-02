// 接入演练对 host 的两处文本修改（脚手架打印的步骤 2、3，ADR-0027 §6）。模式对不上就抛错：host 的写法变了，演练要跟着改。

/** 在 `dependencies` 里加一项并保持键按字母序。 */
export function addServerDependency(packageJson: string, name: string, version: string): string {
  const data = JSON.parse(packageJson) as { dependencies?: Record<string, string> };
  if (data.dependencies === undefined) throw new Error("apps/server/package.json has no dependencies");
  if (name in data.dependencies) throw new Error(`apps/server/package.json already depends on ${name}`);
  data.dependencies = Object.fromEntries(
    Object.entries({ ...data.dependencies, [name]: version }).sort(([a], [b]) => a.localeCompare(b)),
  );
  return `${JSON.stringify(data, null, 2)}\n`;
}

/** 引入游戏声明（按模块路径字母序插在已有 import 里）并追加到 `GAMES` 数组。 */
export function registerInHost(source: string, identifier: string, specifier: string): string {
  const importPattern = /^import \{ [^}]+ \} from "([^"]+)";$/gm;
  const imports = [...source.matchAll(importPattern)];
  const line = `import { ${identifier} } from "${specifier}";`;
  const next = imports.find((match) => (match[1] as string).localeCompare(specifier) > 0);
  if (imports.length === 0) throw new Error("host/index.ts has no single-line imports to anchor on");
  const anchor = next ?? (imports.at(-1) as RegExpMatchArray);
  const at = (anchor.index as number) + (next === undefined ? anchor[0].length : 0);
  const withImport =
    next === undefined
      ? `${source.slice(0, at)}\n${line}${source.slice(at)}`
      : `${source.slice(0, at)}${line}\n${source.slice(at)}`;
  const games = /(export const GAMES[^=]*=\s*\[)([^\]]*)\]/.exec(withImport);
  if (games === null) throw new Error("host/index.ts has no single-array GAMES declaration");
  const replaced = `${games[1]}${(games[2] as string).trimEnd()}, ${identifier}]`;
  return withImport.replace(games[0], replaced);
}
