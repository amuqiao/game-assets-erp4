// A 是已交付的展臂默认款。B、C 只读它的源文件，独立于可编辑的皮肤母版。
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const variants = { skin: "B · Skin 细分", rings: "C · 环形布线" };
const files = ["source.blend", "model.glb", "portrait.png", "drive.png", "shine.png", "run.png"];
const original = "8972929c549dba488065e0e0ddf0f135b7e82b4d4c6da79bb7316265de53b07e";

export function prepareBodies(output, base, sha, register) {
  const dir = join(output, "experiments/bodies");
  const stamp = join(dir, "comparison.json");
  const generate = process.argv.includes("--bodies");
  if (!generate && !existsSync(stamp)) return;
  const baseline = register("default", base, false, undefined, "bodies/original");
  baseline.album = "passengers.swing";
  const last = existsSync(stamp) ? JSON.parse(readFileSync(stamp)) : null;
  const digest = (path) => sha(readFileSync(path));
  const recipe = join(import.meta.dirname, "bodies.py");
  const script = digest(recipe);
  const source = join(base, "source.blend");
  const { image_id: image } = JSON.parse(readFileSync(join(base, "receipt.json")));
  if (digest(source) !== original || !/^sha256:[a-f0-9]{64}$/.test(image) || baseline.sprint !== 26)
    throw Error("Expected the original swing Blender project and bake image");
  function verifyOriginals() {
    if (!existsSync(dir)) return;
    if (!last || digest(join(dir, "source.blend")) !== original)
      throw Error("Move existing comparison before rebuilding: " + dir);
    for (const key of Object.keys(variants)) {
      const file = join(dir, key, "source.blend");
      if (digest(file) !== last[key].files["source.blend"]) throw Error("Edited Blender project: " + file);
    }
  }
  verifyOriginals();
  let result = last;
  if (generate) {
    mkdirSync(dirname(dir), { recursive: true });
    const temp = mkdtempSync(join(dirname(dir), "body-render-"));
    try {
      console.log("Blender · Skin 细分与环形布线");
      execFileSync(
        "docker",
        [
          "run",
          "--rm",
          "--network=none",
          "--pull=never",
          "-v",
          recipe + ":/lab.py:ro",
          "-v",
          source + ":/base.blend:ro",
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
          "/lab.py",
        ],
        { timeout: 420000, maxBuffer: 32 * 1024 * 1024 },
      );
      result = { image, script, baseline: baseline.hash };
      for (const [key, label] of Object.entries(variants)) {
        const hashes = Object.fromEntries(files.map((name) => [name, digest(join(temp, key, name))]));
        result[key] = { label, files: hashes, model_sha256: hashes["model.glb"], builder_id: "local_clay", version: 1 };
      }
      verifyOriginals();
      if (digest(recipe) !== script || digest(source) !== original) throw Error("Body inputs changed during bake");
      mkdirSync(dir, { recursive: true });
      copyFileSync(source, join(dir, "source.blend"));
      for (const key of Object.keys(variants)) {
        mkdirSync(join(dir, key), { recursive: true });
        for (const name of files) copyFileSync(join(temp, key, name), join(dir, key, name));
      }
      writeFileSync(stamp, JSON.stringify(result, null, 2));
    } finally {
      rmSync(temp, { recursive: true });
    }
  }
  if (result.image !== image || result.script !== script || result.baseline !== baseline.hash)
    throw Error("Stale comparison. Run pnpm --filter @erp4/game-bead-bus2 studio:passengers --bodies");
  return [
    { ...baseline, label: "A · 原版", source: "./experiments/bodies/source.blend?v=" + original.slice(0, 12) },
    ...Object.keys(variants).map((key) => register("default", join(dir, key), false, result[key], "bodies/" + key)),
  ];
}
