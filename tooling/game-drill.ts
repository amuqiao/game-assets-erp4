// `pnpm drill:game`（ADR-0027 §6、ADR-0038）：接入演练。在仓库同级的临时 git worktree 里用脚手架建一个演练游戏，按脚手架的
// 接入步骤（`integrationSteps`，与 `erp4 dev new-game` 打印的是同一份数据）接入 host，再跑验证，证明「复制模板就能接入」
// 一直成立。无论成败都清理 worktree 与分支。输出写 var/drill-<时间>.log，终端只打印步骤摘要；退出码 0 通过、1 失败。
// 演练基于当前树（已跟踪文件的未提交修改一并带入）；未跟踪文件带不进 worktree，所以有未跟踪文件时拒绝运行。
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { createWriteStream, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { type IntegrationStep, integrationSteps } from "@erp4/cli/new-game";
import { addServerDependency, registerInHost } from "./drill/edits.ts";

const GAME_ID = "drill-demo";
const root = resolve(import.meta.dirname, "..");

const git = (args: readonly string[], cwd = root): string =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const pad = (n: number) => String(n).padStart(2, "0");
const stampOf = (d: Date) =>
  `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

interface Step {
  readonly name: string;
  /** 外部命令；`edit` 是对 worktree 文件的修改（不起子进程）。 */
  readonly command?: readonly string[];
  readonly edit?: () => void;
}

async function main(): Promise<number> {
  if (git(["ls-files", "--others", "--exclude-standard"]) !== "") {
    process.stderr.write("drill:game: untracked files would be missing from the worktree: git add them first\n");
    return 1;
  }
  const started = new Date();
  const stamp = stampOf(started);
  mkdirSync(join(root, "var"), { recursive: true });
  const logPath = join("var", `drill-${stamp}.log`);
  const log = createWriteStream(join(root, logPath));
  const worktree = join(dirname(root), `${root.split("/").at(-1)}-drill-${stamp}`);
  const branch = `drill-${stamp}`;
  // 已跟踪文件的未提交修改（含暂存）打成一个悬空提交作基点；树干净时就是 HEAD。
  const base = git(["stash", "create"]) || git(["rev-parse", "HEAD"]);
  log.write(`base ${base}\nworktree ${worktree}\nbranch ${branch}\n`);

  let current: ChildProcess | null = null;
  let interrupted = false;
  const killGroup = (signal: NodeJS.Signals) => {
    if (current?.pid !== undefined) process.kill(-current.pid, signal);
  };
  const onSigint = () => {
    interrupted = true;
    killGroup("SIGTERM");
  };
  process.once("SIGINT", onSigint);

  const run = (command: readonly string[]): Promise<number> =>
    new Promise((resolveRun, reject) => {
      const [bin, ...args] = command as [string, ...string[]];
      log.write(`\n$ ${command.join(" ")}\n`);
      const child = spawn(bin, args, {
        cwd: worktree,
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
        env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0", CI: "" },
      });
      current = child;
      child.stdout.on("data", (chunk: Buffer) => log.write(chunk));
      child.stderr.on("data", (chunk: Buffer) => log.write(chunk));
      child.on("error", reject);
      child.on("close", (code) => resolveRun(code ?? 1));
    });

  const inTree = (path: string) => join(worktree, path);
  const edit = (path: string, change: (text: string) => string) => () =>
    writeFileSync(inTree(path), change(readFileSync(inTree(path), "utf8")));

  const wiringOf = (step: IntegrationStep): Step[] => {
    const action = step.action;
    if (action.kind === "server-dependency")
      return [
        {
          name: `接入：apps/server/package.json 加 ${action.name}`,
          edit: edit("apps/server/package.json", (text) => addServerDependency(text, action.name, action.version)),
        },
      ];
    if (action.kind === "host-register")
      return [
        {
          name: `接入：host/index.ts 登记 ${action.identifier}`,
          edit: edit("apps/server/host/index.ts", (text) => registerInHost(text, action.identifier, action.specifier)),
        },
      ];
    if (action.kind === "run")
      return [
        {
          name: step.text.split("（")[0] as string,
          command: [
            action.command,
            ...action.args,
            ...(action.command === "pnpm" && action.args[0] === "install" ? ["--ignore-scripts"] : []),
          ],
        },
      ];
    return []; // manual：开发者自己的活，演练不做
  };
  const wiring = integrationSteps(GAME_ID).flatMap(wiringOf);
  const game = `games/${GAME_ID}`;
  const steps: Step[] = [
    // 新工作树没有 node_modules，CLI 启动时就会加载 SDK。接入新包后再按清单重建链接。
    { name: "安装工作树依赖", command: ["pnpm", "install", "--frozen-lockfile", "--ignore-scripts"] },
    {
      name: `erp4 dev new-game ${GAME_ID}`,
      command: ["node", "apps/cli/src/main.ts", "dev", "new-game", GAME_ID],
    },
    ...wiring,
    { name: "pnpm typecheck", command: ["pnpm", "typecheck"] },
    { name: "pnpm deps", command: ["pnpm", "deps"] },
    {
      name: "新游戏 unit 测试（含 job-contract、tool-contract）",
      command: ["pnpm", "exec", "vitest", "run", "--project", "unit", game],
    },
    // 真实装配后经 G10 列出、G11 调用全部游戏的工具示例（含新游戏，ADR-0027 §8）。
    {
      name: "工具 G10/G11（http）",
      command: ["pnpm", "exec", "vitest", "run", "--project", "http", "apps/server/test/http/game-tools.test.ts"],
    },
    { name: "contract 层测试", command: ["pnpm", "exec", "vitest", "run", "--project", "contract"] },
  ];

  let failed: string | null = null;
  const results: string[] = [];
  let worktreeAdded = false;
  try {
    git(["worktree", "add", "-b", branch, worktree, base]);
    worktreeAdded = true;
    for (const [index, step] of steps.entries()) {
      if (interrupted) {
        failed = "interrupted";
        break;
      }
      const label = `[${index + 1}/${steps.length}] ${step.name}`;
      const t0 = Date.now();
      let code = 0;
      try {
        if (step.edit !== undefined) {
          log.write(`\n# ${step.name}\n`);
          step.edit();
        } else code = await run(step.command as readonly string[]);
      } catch (error) {
        log.write(`\n${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
        code = 1;
      }
      const line = `${label} ${code === 0 ? "ok" : `FAILED (exit ${code})`} ${((Date.now() - t0) / 1000).toFixed(1)}s`;
      results.push(line);
      process.stderr.write(`${line}\n`);
      if (code !== 0) {
        failed = step.name;
        break;
      }
    }
  } finally {
    process.removeListener("SIGINT", onSigint);
    if (worktreeAdded) {
      git(["worktree", "remove", "--force", worktree]);
      rmSync(worktree, { recursive: true, force: true });
    }
    git(["branch", "-D", branch]);
    git(["worktree", "prune"]);
  }
  const verdict = failed === null ? "passed" : `failed at: ${failed}`;
  const total = ((Date.now() - started.getTime()) / 1000).toFixed(1);
  const summary = `\ndrill:game ${verdict} (${total}s); worktree and branch cleaned; log ${logPath}\n`;
  process.stderr.write(summary);
  await new Promise<void>((done) => log.end(`${results.join("\n")}\n${summary}`, done));
  return interrupted ? 130 : failed === null ? 0 : 1;
}

process.exit(await main());
