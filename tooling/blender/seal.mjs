// 只从明确的本地快照或一次提交读普通文件。构建上下文不包含项目其他目录。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [path, rev, ...rest] = process.argv.slice(2);
if (
  !/^games\/[a-z0-9-]+\/builders\/[a-z0-9-]+$/.test(path) ||
  !(rev === "--snapshot" || /^[a-f0-9]{40}$/.test(rev)) ||
  rest.length
)
  throw new Error("Usage: node tooling/blender/seal.mjs games/<game>/builders/<name> --snapshot|<full-commit>");
process.chdir(fileURLToPath(new URL("../..", import.meta.url)));
const git = (...args) => execFileSync("git", ["--no-replace-objects", ...args], { maxBuffer: 32 * 1024 * 1024 });
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const local = rev === "--snapshot";
if (!local && git("cat-file", "-t", rev).toString().trim() !== "commit") throw new Error("Expected a commit");
function read(file) {
  if (local) {
    let part = ".";
    for (const name of file.split("/")) {
      part += `/${name}`;
      if (lstatSync(part).isSymbolicLink()) throw new Error("Symlink in source");
    }
    if (!lstatSync(file).isFile()) throw new Error("Expected regular file");
    return readFileSync(file);
  }
  const row = git("ls-tree", "-z", rev, "--", file).toString();
  const match = /^100(644|755) blob ([a-f0-9]{40})\t([^\0]+)\0$/.exec(row);
  if (!match || match[3] !== file) throw new Error("Expected Git blob");
  return git("cat-file", "blob", match[2]);
}
const meta = read(`${path}/builder.json`);
const spec = JSON.parse(meta);
const names = ["builder.json", ...spec.files].sort();
if (
  spec.game_id !== path.split("/")[1] ||
  spec.entry !== "entry.py" ||
  !names.includes("entry.py") ||
  names.some((n) => !/^[a-z0-9_-]+\.(py|png|json)$/.test(n)) ||
  new Set(names).size !== names.length
)
  throw new Error("Invalid builder manifest");
const found = local
  ? readdirSync(path)
  : git("ls-tree", "-z", "--name-only", `${rev}:${path}`).toString().split("\0").slice(0, -1);
if (JSON.stringify(found.sort()) !== JSON.stringify(names)) throw new Error("Unlisted or missing files");
const files = names.map((name) => [name, name === "builder.json" ? meta : read(`${path}/${name}`)]);
const entries = files.map(([name, data]) => [name, data.length, sha(data)]);
const source_sha256 = sha(JSON.stringify(entries));
const origin = local ? "snapshot" : rev;
const runner = read("tooling/blender/render.py");
const docker = read("tooling/blender/Dockerfile.builder");
const dir = resolve("var/blender-packages", source_sha256, origin, sha(Buffer.concat([runner, docker])));
const manifest = { origin, path, source_sha256, entries };
mkdirSync(`${dir}/package`, { recursive: true });
function save(name, data) {
  try {
    writeFileSync(`${dir}/${name}`, data, { flag: "wx", mode: 0o444 });
  } catch (err) {
    if (
      err.code !== "EEXIST" ||
      !lstatSync(`${dir}/${name}`).isFile() ||
      !readFileSync(`${dir}/${name}`).equals(Buffer.from(data))
    )
      throw err;
  }
}
for (const [name, data] of files) save(`package/${name}`, data);
save("Dockerfile", docker);
save("render.py", runner);
save("manifest.json", `${JSON.stringify(manifest, null, 2)}\n`);
console.log(JSON.stringify({ dir, origin, source_sha256 }));
