// 只核对 Git 已登记的路径。忽略目录中的工作副本不能让断链检查通过。
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const cwd = fileURLToPath(new URL("../../../", import.meta.url));
const files = new Set(execFileSync("git", ["ls-files", "-z"], { cwd, encoding: "utf8" }).split("\0").filter(Boolean));
const read = (file: string) => readFileSync(posix.join(cwd, file), "utf8");

test("each ADR is discoverable in its owner's index", () => {
  for (const file of files) {
    const parts = /^(games\/[^/]+\/)?docs\/adr\/(\d{4}-[^/]+\.md)$/.exec(file);
    if (!parts) continue;
    const index = parts[1] ? `${parts[1]}docs/README.md` : "docs/adr/README.md";
    const target = posix.relative(posix.dirname(index), file);
    expect(read(index), file).toContain(`](${target})`);
  }
});

test("repository documentation links resolve without local research or build outputs", () => {
  const targets = new Set<string>();
  for (const file of files) {
    for (let path = file; path !== "."; path = posix.dirname(path)) targets.add(path);
  }
  const missing: string[] = [];
  for (const file of files) {
    if (!file.endsWith(".md") || file === "CLAUDE.md") continue;
    // 项目使用的行内相对路径。示例代码、站外地址和页内锚点不参与路径核对。
    const text = read(file).replace(/^```[^\n]*\n[\s\S]*?^```\s*$/gm, "");
    for (const [, url] of text.matchAll(/\]\(([^\s)]+)\)/g)) {
      if (!url || /^(?:#|[\w+.-]+:|\/\/)/.test(url)) continue;
      const [target] = url.split(/[?#]/);
      if (!target) continue;
      const dest = posix.join(posix.dirname(file), decodeURIComponent(target)).replace(/\/$/, "");
      if (!targets.has(dest)) missing.push(`${file} -> ${url}`);
    }
  }
  expect(missing).toEqual([]);
});

test("durable research is indexed by its owner and raw material stays local", () => {
  const template = "docs/research/template.md";
  expect(files.has(template)).toBe(true);
  for (const file of files) {
    if (!/(^|\/)docs\/research\//.test(file) || file === template) continue;
    expect(file).toMatch(/^(games\/[^/]+\/)?docs\/research\/notes\/[^/]+\.md$/);
    const owner = file.slice(0, file.indexOf("docs/research/"));
    expect(read(`${owner}docs/README.md`), file).toContain(`](${file.slice(owner.length + 5)})`);
  }
});
test("ignore rules distinguish original inputs, attachments and shared text", () => {
  const local = [
    "docs/research/old.md",
    "docs/research/local/report.md",
    "docs/research/notes/recording.mov",
    "games/demo/docs/research/template.md",
    "games/demo/docs/research/assets/x.png",
    "games/demo/docs/research/notes/raw.csv",
    "games/demo/docs/research/notes/nested/a.md",
    ".data/example.png",
    "var/scratch/a.ts",
    ".env.local",
  ];
  const shared = [
    ".env.example",
    "docs/research/template.md",
    "docs/research/notes/topic.md",
    "games/demo/docs/research/notes/topic.md",
    "games/demo/docs/adr/0001-scope.md",
    "games/demo/src/server/job.ts",
  ];
  const ignored = execFileSync(
    "git",
    ["-c", "core.excludesFile=/dev/null", "check-ignore", "--no-index", "--stdin", "-z"],
    { cwd, input: `${[...local, ...shared].join("\0")}\0`, encoding: "utf8" },
  );
  expect(ignored.split("\0").filter(Boolean)).toEqual(local);
});
