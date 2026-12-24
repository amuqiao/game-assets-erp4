// 游戏脚手架从 Git 索引读取示例模板（ADR-0038 §3、ADR-0027 §6），不接触工作区的草稿和本地资料。
// 名称按模板的拼写转换，保留 SDK 字段 examples。接入 host 的步骤由命令打印，开发者自行登记。
// 游戏的 Job 命名空间固定为游戏 id 的 snake 写法（装配强制），所以模板 `module.ts` 声明的每个 Job 类型
// （`example.notes_write`、`example.art_draw`……）在所有文件里按整词只换命名空间（`space_cats.notes_write`）。
// 错误前缀与命名空间都从 `@erp4/sdk/naming` 推出，与平台同一份实现（ADR-0038 §3）。
import { execFileSync } from "node:child_process";
import { lstat, mkdir, writeFile } from "node:fs/promises";
import { dirname, extname, join, relative } from "node:path";
import { gameErrorPrefix, jobNamespace } from "@erp4/sdk/naming";

/** A game id (kebab-case, as assembly checks it). */
const KEBAB = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

const TEMPLATE = "example";
const TEMPLATE_PREFIX = `games/${TEMPLATE}/`;
const TEMPLATE_TEXT = new Set([".ts", ".tsx", ".js", ".mjs", ".md", ".json", ".html", ".css"]);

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
  return lstat(path).then(
    () => true,
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return false;
      throw error;
    },
  );
}

// 文件名、文件类型和正文都取自同一份索引快照。只读普通文件，避免通过链接带入模板外资料。
function templateFiles(root: string) {
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: root,
      env: { PATH: process.env.PATH, HOME: process.env.HOME },
      maxBuffer: 32 * 1024 * 1024,
    });
  const entries = git("ls-files", "--stage", "-z", "--", TEMPLATE_PREFIX).toString().split("\0").filter(Boolean);
  return entries.map((entry) => {
    const tab = entry.indexOf("\t");
    const path = entry.slice(tab + 1);
    const [mode, oid, stage] = entry.slice(0, tab).split(" ");
    if ((mode !== "100644" && mode !== "100755") || stage !== "0" || !oid)
      throw new NewGameError(`模板只支持无冲突的普通文件，请检查 ${path}`);
    return {
      name: path.slice(TEMPLATE_PREFIX.length),
      mode: mode === "100755" ? 0o755 : 0o644,
      bytes: git("cat-file", "blob", oid),
    };
  });
}

/** 从模板生成新游戏，返回新目录及写入的文件清单。 */
export async function newGame(root: string, id: string): Promise<{ readonly dir: string; readonly files: string[] }> {
  if (!KEBAB.test(id)) throw new NewGameError(`游戏 id「${id}」须为 kebab-case（如 space-cats）`);
  if (id === TEMPLATE) throw new NewGameError("游戏 id 不能是模板自己的 example");
  const dir = join(root, "games", id);
  if (await exists(dir)) throw new NewGameError(`${relative(root, dir)} 已存在`);
  const source = templateFiles(root);
  const module = source.find((file) => file.name === "module.ts");
  if (!module || !source.some((file) => file.name === "package.json"))
    throw new NewGameError("请先将 games/example 的 module.ts 和 package.json 登记到 Git");
  const types = templateJobTypes(module.bytes.toString("utf8"));
  const files: string[] = [];
  await mkdir(dir);
  for (const { name, mode, bytes } of source) {
    const file = join(dir, name);
    const content = TEMPLATE_TEXT.has(extname(name))
      ? renamed(renamedJobTypes(bytes.toString("utf8"), types, id), id)
      : bytes;
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content, { flag: "wx", mode });
    files.push(relative(root, file));
  }
  return { dir, files };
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
