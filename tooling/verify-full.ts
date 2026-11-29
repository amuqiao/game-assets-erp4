// `pnpm verify:full` (AGENTS §11, ADR-0037 §3): verify + the player builds (before e2e and Playwright need them,
// ADR-0029 §1) + integration + e2e + perf (alone, after them) + the workbench's Playwright layout checks, on a fully
// staged tree. Output is copied to var/verify-full-<time>.log; the tree must not change while it runs.
import { execFileSync, spawn } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";

const git = (args: readonly string[]): string => execFileSync("git", args, { encoding: "utf8" }).trim();

if (git(["diff", "--name-only"]) !== "" || git(["ls-files", "--others", "--exclude-standard"]) !== "") {
  process.stderr.write("verify:full checks the staged tree: stage every change (git add) first\n");
  process.exit(1);
}

mkdirSync("var", { recursive: true });
const logPath = `var/verify-full-${new Date().toISOString().replaceAll(":", "-")}.log`;
const log = createWriteStream(logPath);
const tree = git(["write-tree"]);
log.write(`tree ${tree}\n`);

const run = (command: string, args: readonly string[]): Promise<number> =>
  new Promise((resolve, reject) => {
    log.write(`\n$ ${command} ${args.join(" ")}\n`);
    const child = spawn(command, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
    });
    child.stdout.on("data", (chunk: Buffer) => {
      process.stdout.write(chunk);
      log.write(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      process.stderr.write(chunk);
      log.write(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => resolve(code ?? 1));
  });

const steps: [string, string[]][] = [
  ["pnpm", ["verify"]],
  ["pnpm", ["players:build"]],
  ["pnpm", ["exec", "vitest", "run", "--project", "integration", "--project", "e2e"]],
  ["pnpm", ["exec", "vitest", "run", "--project", "perf"]],
  ["pnpm", ["--filter", "@erp4/web", "test:layout"]],
];
let failed = false;
for (const [command, args] of steps) {
  if ((await run(command, args)) !== 0) {
    failed = true;
    break;
  }
}
const changed = git(["write-tree"]) !== tree || git(["diff", "--name-only"]) !== "";
const verdict = failed
  ? "FAILED"
  : changed
    ? "FAILED: the tree changed while verifying; rerun"
    : `passed for tree ${tree}`;
log.end(`\nverify:full ${verdict}\n`);
process.stderr.write(`verify:full ${verdict} (log: ${logPath})\n`);
process.exit(failed || changed ? 1 : 0);
