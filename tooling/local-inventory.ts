// 只统计 Git 已忽略且未跟踪的文件。按路径汇总逻辑字节，不打开文件，也不跟随符号链接。
import { spawn } from "node:child_process";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const labels = {
  backup: "恢复备份，保护",
  source: "原件或复产依据，保护",
  config: "本地设置，保护",
  research: "研究资料，按主题复核",
  dependency: "依赖，先确认可重装",
  build: "构建与缓存，可重建",
  evidence: "验收记录，按保留策略",
  log: "日志，核实使用状态",
  scratch: "试作，确认原件后复核",
  review: "用途未确认，保留",
};
type Kind = keyof typeof labels;
type Row = { path: string; kind: Kind; bytes: number; count: number };

function classify(file: string): [string, Kind] {
  const parts = file.split("/");
  const head = parts[0];
  const research = file.match(/^((?:games\/[^/]+\/)?docs\/research)(?=\/)(?:\/(assets|local)\/([^/]+))?/);
  if (research) return [research[2] ? research[0] : `${research[1]}/（散件）`, "research"];
  if (head === "var") {
    const section = parts[1];
    if (parts.length === 2) {
      if (/^var\/(verify-full|perf)-.*\.log$/.test(file)) return ["var/verify", "evidence"];
      if (file.endsWith(".log")) return ["var/*.log", "log"];
      return ["var/（散件）", "review"];
    }
    const path = `var/${section}`;
    switch (section) {
      case "backups":
        return [path, "backup"];
      case "blender-packages":
      case "titles":
        return [path, "source"];
      case "models":
        return [path, "dependency"];
      case "verify":
        return [path, "evidence"];
      case "log":
      case "logs":
        return [path, "log"];
      case "scratch":
        return [parts.slice(0, parts[2] === "games" ? 5 : 4).join("/"), "scratch"];
      default:
        return [path, "review"];
    }
  }
  if (file.startsWith("apps/web/studios/")) return ["apps/web/studios", "build"];
  const folders = parts.slice(0, -1);
  for (const [i, name] of folders.entries()) {
    const path = parts.slice(0, i + 1).join("/");
    if (name === "node_modules") return [path, "dependency"];
    if (name === ".data") return [path, "source"];
    if (name === "var") return [path, "review"];
    if (name === ".vscode" || name === ".claude") return [path, "config"];
    if (["dist", "__pycache__", ".ruff_cache"].includes(name)) return [path, "build"];
    if (["coverage", "playwright-report", "test-results", "blob-report"].includes(name)) return [path, "evidence"];
  }
  if (/(^|\/)\.env($|\.)/.test(file)) return ["本机环境配置", "config"];
  if (file.endsWith(".tsbuildinfo") || file.endsWith(".DS_Store")) return ["编译及系统缓存", "build"];
  if (file.endsWith(".log")) return ["其他日志", "log"];
  return [folders.join("/") || "根目录散件", "review"];
}

export async function inventory(root: string) {
  const groups = new Map<string, Row>();
  let vanished = 0;
  // 让 Git 解析本地与仓库的实际忽略规则。分块接收 NUL 分隔的路径，避免依赖目录撑爆缓冲区。
  const child = spawn("git", ["ls-files", "--others", "--ignored", "--exclude-standard", "-z"], {
    cwd: root,
    stdio: ["ignore", "pipe", "inherit"],
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
  });
  const exit = new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  let tail = "";
  try {
    for await (const chunk of child.stdout.setEncoding("utf8")) {
      const paths = (tail + chunk).split("\0");
      tail = paths.pop() as string;
      for (const file of paths) {
        const info = lstatSync(join(root, file), { throwIfNoEntry: false });
        if (!info) {
          vanished++;
          continue;
        }
        const [path, kind] = classify(file);
        const key = `${kind}\0${path}`;
        const row = groups.get(key) ?? { path, kind, bytes: 0, count: 0 };
        row.bytes += info.size;
        row.count++;
        groups.set(key, row);
      }
    }
  } catch (error) {
    child.kill();
    throw error;
  }
  const status = await exit;
  if (status !== 0 || tail) throw Error("Incomplete Git inventory");
  const rows = [...groups.values()].sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path));
  return { rows, vanished };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== "--json"))
    throw Error("Usage: pnpm local:inventory [--json]");
  const report = await inventory(fileURLToPath(new URL("../", import.meta.url)));
  if (args.length) console.log(JSON.stringify(report));
  else {
    console.log("只读盘点 · Git 忽略且未跟踪的文件（逻辑大小，非可释放空间）");
    for (const [key, label] of Object.entries(labels)) {
      const total = report.rows.filter((row) => row.kind === key).reduce((sum, row) => sum + row.bytes, 0);
      if (total > 0) console.log(`${(total / 1048576).toFixed(2).padStart(10)} MiB  ${label}`);
    }
    console.log("\n各组明细（由大到小）");
    for (const row of report.rows)
      console.log(
        `${(row.bytes / 1048576).toFixed(2).padStart(10)} MiB  ${String(row.count).padStart(7)} 件  ${labels[row.kind]}  ${JSON.stringify(row.path)}`,
      );
    console.log(
      `扫描期间消失 ${report.vanished} 项。未计入 Docker 卷和仓库外文件。处置前请查 docs/guides/maintenance.md。`,
    );
  }
}
