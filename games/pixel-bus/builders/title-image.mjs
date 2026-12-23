// 在维护端封装。Worker 仅按完整镜像 ID 在无网络的容器中执行。
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hash } from "./local-blender.mjs";

const { dir, source_sha256 } = JSON.parse(
  execFileSync(process.execPath, ["tooling/blender/seal.mjs", "games/pixel-bus/builders/title-v1", "--snapshot"]),
);
const font = "ZCOOLKuaiLe-Regular.ttf";
const spec = JSON.parse(readFileSync(`${dir}/package/builder.json`));
if (hash(readFileSync(`var/titles/font/${font}`)) !== spec.font_sha256) throw Error("Unexpected title font");
const deps = JSON.parse(readFileSync(`${dir}/package/shape.py`, "utf8").match(/^# dependencies = (.*)$/m)[1]);
const root = mkdtempSync("var/title-image-");
try {
  execFileSync(
    "uv",
    [
      "pip",
      "install",
      "--target",
      `${root}/deps`,
      "--python-platform",
      "aarch64-manylinux_2_28",
      "--python-version",
      "3.13",
      "--only-binary",
      ":all:",
      ...deps,
    ],
    { stdio: "inherit" },
  );
  cpSync(`${dir}/render.py`, `${root}/render.py`);
  cpSync(new URL("./title-runner.py", import.meta.url), `${root}/title-runner.py`);
  cpSync(`${dir}/package`, `${root}/package`, { recursive: true });
  for (const file of [font, "OFL.txt"]) cpSync(`var/titles/font/${file}`, `${root}/${file}`);
  writeFileSync(`${root}/source`, source_sha256);
  writeFileSync(
    `${root}/Dockerfile`,
    `FROM erp4-blender:local
COPY deps /opt/erp4/deps
COPY package /opt/erp4/package
COPY source render.py title-runner.py ZCOOLKuaiLe-Regular.ttf OFL.txt /opt/erp4/
ENTRYPOINT ["/usr/bin/timeout","--signal=KILL","120s","/usr/bin/python3","/opt/erp4/title-runner.py"]
`,
  );
  execFileSync(
    "docker",
    [
      "build",
      "--network=none",
      // 宿主侧据此核对镜像封存的源码与游戏声明一致（ADR-0046）。
      "--label",
      `erp4.builder=${spec.game_id}/${spec.builder_id}@${spec.version}`,
      "--label",
      `erp4.source_sha256=${source_sha256}`,
      "--iidfile",
      "var/title-job.id",
      "-t",
      `erp4-blender:title-${source_sha256.slice(0, 12)}`,
      root,
    ],
    { stdio: "inherit" },
  );
  console.log({ source_sha256, image_id: readFileSync("var/title-job.id", "utf8").trim() });
} finally {
  rmSync(root, { recursive: true, force: true });
}
