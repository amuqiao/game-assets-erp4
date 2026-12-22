import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

// 本机美术工具。只运行当前审阅过的制作包快照，不执行外来模型、下载附件或指定路径的脚本。
const blender = "/Applications/Blender.app/Contents/MacOS/Blender";
const profile = `(version 1)
(allow default)
(deny network*)
(deny file-write* (require-not (subpath (param "OUTPUT"))))
(deny file-read* (subpath (param "USERHOME")))
(allow file-read* (subpath (param "SOURCE")) (subpath (param "OUTPUT")))`;

export function environment() {
  // 记录实际 Mac 应用镜像，包含可执行文件和已签名的资源清单。与服务端 Docker 镜像分开。
  const exe = hash(readFileSync(blender));
  const resources = hash(readFileSync(join(blender, "../../_CodeSignature/CodeResources")));
  return { platform: process.platform, arch: process.arch, exe, resources };
}

export function run(source, output, args) {
  execFileSync(
    "/usr/bin/sandbox-exec",
    [
      "-D",
      `OUTPUT=${output}`,
      "-D",
      `SOURCE=${source}`,
      "-D",
      `USERHOME=${homedir()}`,
      "-p",
      profile,
      blender,
      "-b",
      "-t",
      "5",
      "-noaudio",
      "--factory-startup",
      "--disable-autoexec",
      "--python-exit-code",
      "1",
      ...args,
    ],
    { env: { HOME: output, TMPDIR: `${output}/`, PATH: "/usr/bin:/bin" }, timeout: 180000, stdio: "inherit" },
  );
}
