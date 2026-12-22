// 从固定的 ERP4 原件和镜像重烘一对试样。源文件、模型和图集只在本地工作台保存。
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";

export function prepareDome(output, release, sha, manifest) {
  const recipe = join(import.meta.dirname, "dome.py");
  const source = join(release, "source.json");
  const { image, originals } = JSON.parse(readFileSync(source));
  const digest = (path) => sha(readFileSync(path));
  const id = sha(Buffer.concat([readFileSync(source), readFileSync(recipe)])).slice(0, 16);
  const path = "experiments/dome-" + id;
  const dir = join(output, path);
  const skins = ["default", "kitten"];
  if (process.argv.includes("--dome") && !existsSync(dir)) {
    if (!/^sha256:[a-f0-9]{64}$/.test(image)) throw Error("Invalid Blender image");
    const mounts = skins.flatMap((skin) => {
      const base = join(release, "final", skin);
      const file = join(base, "source.blend");
      const receipt = JSON.parse(readFileSync(join(base, "receipt.json")));
      if (digest(file) !== originals[skin] || receipt.image_id !== image || receipt.source_sha256 !== digest(source))
        throw Error("Unexpected dome source: " + skin);
      return ["-v", file + ":/" + skin + ".blend:ro"];
    });
    mkdirSync(join(output, "experiments"), { recursive: true });
    const temp = mkdtempSync(join(output, "experiments/render-"));
    try {
      execFileSync(
        "docker",
        [
          "run",
          "--rm",
          "--pull=never",
          "--network=none",
          ...mounts,
          "-v",
          recipe + ":/dome.py:ro",
          "-v",
          temp + ":/review",
          "--entrypoint",
          "/usr/bin/blender",
          image,
          "-b",
          "-t",
          "6",
          "-noaudio",
          "--factory-startup",
          "--disable-autoexec",
          "--python-exit-code",
          "1",
          "-P",
          "/dome.py",
        ],
        { timeout: 420000, maxBuffer: 32 * 1024 * 1024 },
      );
      const hashes = {};
      for (const skin of skins)
        for (const file of ["drive.png", "source.blend", "model.glb"])
          hashes[skin + "/" + file] = digest(join(temp, skin, file));
      writeFileSync(join(temp, "files.json"), JSON.stringify(hashes));
      renameSync(temp, dir);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }
  if (!existsSync(dir)) return;
  const hashes = JSON.parse(readFileSync(join(dir, "files.json")));
  for (const skin of skins) {
    for (const file of ["drive.png", "source.blend", "model.glb"])
      if (digest(join(dir, skin, file)) !== hashes[skin + "/" + file]) throw Error("Changed dome trial: " + dir);
    const png = PNG.sync.read(readFileSync(join(dir, skin, "drive.png")));
    if (png.width !== 432 || png.height !== 60) throw Error("Invalid dome atlas: " + skin);
    for (let frame = 0; frame < 9; frame++) {
      const alpha = (x) => png.data[(20 * png.width + frame * 48 + x) * 4 + 3];
      for (let x = 0; x < 48; x++) {
        if (alpha(x) !== (x >= 4 && x < 44 ? 255 : 0)) throw Error("Invalid dome head: " + skin);
      }
    }
    manifest[skin].baseline.dome = "./" + path + "/" + skin + "/drive.png";
  }
}
