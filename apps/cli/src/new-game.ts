// `erp4 dev new-game <id>` (ADR-0038 §3, ADR-0027 §6; C-games-03): copies the template `games/example` to
// `games/<id>` and renames it — the only CLI command that works on repository files instead of the api (no database).
// Names follow the template's spelling: `EXAMPLE` → the error prefix (`SPACE_CATS`), `Example` → PascalCase, `example`
// before an upper-case letter → camelCase (`exampleGame` → `spaceCatsGame`), any other `example` (but not the SDK
// field `examples`) → the id (package name, game id, exporter formats). Dependencies (`node_modules`) and build output (`dist`) are not copied. Registering the
// game in the host is left to the developer: the command prints the next steps.
// 游戏的 Job 命名空间固定为游戏 id 的 snake 写法（装配强制），所以模板 `module.ts` 声明的每个 Job 类型
// （`example.notes_write`、`example.art_draw`……）在所有文件里按整词只换命名空间（`space_cats.notes_write`）。
// 错误前缀与命名空间都从 `@erp4/sdk/naming` 推出，与平台同一份实现（ADR-0038 §3）。
import { cp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { gameErrorPrefix, jobNamespace } from "@erp4/sdk/naming";

/** A game id (kebab-case, as assembly checks it). */
const KEBAB = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

const TEMPLATE = "example";
const SKIPPED = new Set(["node_modules", "dist"]);
/** 不复制的路径段：依赖、构建产物与类型检查的增量缓存（`*.tsbuildinfo`）。 */
const skipped = (segment: string) => SKIPPED.has(segment) || segment.endsWith(".tsbuildinfo");

export class NewGameError extends Error {}

const words = (id: string) => id.split("-");
const capitalized = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * 模板 `module.ts` 声明的 Job 类型名：`defineJob({` 后的第一个字段 `type: "<命名空间>.<名称>"`（模板的写法），按出现
 * 顺序。只认声明，模板引用的平台类型（`images.generate`）不在其中，不会被改名。
 */
export function templateJobTypes(moduleSource: string): string[] {
  return [...moduleSource.matchAll(/defineJob\(\{\s*type:\s*"([a-z][a-z0-9_]*\.[a-z][a-z0-9_]*)"/g)].map(
    (m) => m[1] as string,
  );
}

/** 模板的一个 Job 类型名在新游戏里的名字：只换命名空间，`example.notes_write` → `space_cats.notes_write`。 */
export function renamedJobType(type: string, id: string): string {
  return `${jobNamespace(id)}.${type.slice(type.indexOf(".") + 1)}`;
}

/** 把文本里整词出现的模板 Job 类型名换成新名字（`notes.txt`、`notes.tallied` 这类不是类型的不动）。 */
export function renamedJobTypes(text: string, types: readonly string[], id: string): string {
  if (types.length === 0) return text;
  const escaped = types.map((t) => t.replaceAll(".", "\\."));
  const pattern = new RegExp(`(?<![\\w.])(${escaped.join("|")})(?![\\w])`, "g");
  return text.replace(pattern, (type) => renamedJobType(type, id));
}

/** The template's spellings and what each becomes for `id`. */
export function renamed(text: string, id: string): string {
  const upper = gameErrorPrefix(id);
  const pascal = words(id).map(capitalized).join("");
  const camel = pascal.charAt(0).toLowerCase() + pascal.slice(1);
  return (
    text
      .replaceAll("EXAMPLE", upper)
      .replaceAll("Example", pascal)
      .replace(/example(?=[A-Z])/g, camel)
      // 复数 `examples` 是 SDK 的字段名（工具声明的示例入参），不是模板名。
      .replace(/example(?!s\b)/g, id)
  );
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return false;
      throw error;
    },
  );
}

async function filesOf(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries
    .filter((e) => e.isFile() && !relative(dir, join(e.parentPath, e.name)).split("/").some(skipped))
    .map((e) => join(e.parentPath, e.name))
    .sort();
}

/** Copies and renames the template; returns the new directory and the files written. */
export async function newGame(root: string, id: string): Promise<{ readonly dir: string; readonly files: string[] }> {
  if (!KEBAB.test(id)) throw new NewGameError(`游戏 id「${id}」须为 kebab-case（如 space-cats）`);
  if (id === TEMPLATE) throw new NewGameError("游戏 id 不能是模板自己的 example");
  const template = join(root, "games", TEMPLATE);
  const dir = join(root, "games", id);
  if (!(await exists(template))) throw new NewGameError(`找不到模板 ${relative(root, template)}`);
  if (await exists(dir)) throw new NewGameError(`${relative(root, dir)} 已存在`);
  await cp(template, dir, {
    recursive: true,
    errorOnExist: true,
    filter: (source) => !relative(template, source).split("/").some(skipped),
  });
  const files = await filesOf(dir);
  const types = templateJobTypes(await readFile(join(template, "module.ts"), "utf8"));
  for (const file of files)
    await writeFile(file, renamed(renamedJobTypes(await readFile(file, "utf8"), types, id), id));
  return { dir, files: files.map((f) => relative(root, f)) };
}

/**
 * 接入动作（结构化数据）：`nextSteps` 的打印文本与 `pnpm drill:game` 的演练动作都从同一份步骤生成（ADR-0027 §6）。
 * `manual` 是开发者自己的活（演练不做）；其余由演练按数据执行。
 */
export type StepAction =
  | { readonly kind: "server-dependency"; readonly name: string; readonly version: string }
  | { readonly kind: "host-register"; readonly identifier: string; readonly specifier: string }
  | { readonly kind: "run"; readonly command: string; readonly args: readonly string[] }
  | { readonly kind: "manual" };

export interface IntegrationStep {
  readonly text: string;
  readonly action: StepAction;
}

/** 接入步骤（host 的登记是开发者自己的代码，ADR-0013 §2）。 */
export function integrationSteps(id: string): IntegrationStep[] {
  const camel = renamed("exampleGame", id);
  const name = `@erp4/game-${id}`;
  return [
    {
      text: `在 apps/server/package.json 的 dependencies 加 "${name}": "workspace:*"`,
      action: { kind: "server-dependency", name, version: "workspace:*" },
    },
    {
      text: `在 apps/server/host/index.ts 引入 ${camel}（${name}/module）并加入 GAMES`,
      action: { kind: "host-register", identifier: camel, specifier: `${name}/module` },
    },
    {
      text: `pnpm install（链接新包 ${name}）`,
      action: { kind: "run", command: "pnpm", args: ["install"] },
    },
    {
      text: `改写 module.ts 的标题、产品、Job 与工具（src/server/tools/），同步改写 README.md（模板内容来自 example；Job 类型已改名到命名空间 ${jobNamespace(id)}，如 ${renamedJobType("example.notes_write", id)}）`,
      action: { kind: "manual" },
    },
    {
      text: `种子：games/${id}/seed.ts 是模板带来的开发数据，改写成本游戏的；在 apps/cli/package.json 加 "${name}": "workspace:*"，在 apps/cli/src/seed.ts 的清单登记 ${name}/seed 的 SEED，再 pnpm install（单元测试核对清单与 host 的 GAMES 一致）`,
      action: { kind: "manual" },
    },
    {
      text: "pnpm contract:export（新游戏进入 OpenAPI，合同漂移测试才会过）",
      action: { kind: "run", command: "pnpm", args: ["contract:export"] },
    },
    {
      text: "pnpm players:build（模板带试玩器，缺构建产物时 api 启动失败）",
      action: { kind: "run", command: "pnpm", args: ["players:build"] },
    },
    { text: "接入清单见 docs/guides/new-game.md；接入后可跑 pnpm drill:game 验证脚手架", action: { kind: "manual" } },
  ];
}

/** 打印给开发者的下一步。 */
export function nextSteps(id: string): string[] {
  return integrationSteps(id).map((step, index) => `${index + 1}. ${step.text}`);
}
