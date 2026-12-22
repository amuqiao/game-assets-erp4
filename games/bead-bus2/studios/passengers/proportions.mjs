// 只供工作台审形。A 读取历史模型，B、C 从同一封存镜像离线试制。
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";

export function proportions(output, baseline, receipt, sha) {
  const folder = "experiments/proportions";
  const dir = join(output, folder);
  const stamp = join(dir, "comparison.json");
  const regenerate = process.argv.includes("--proportions");
  if (!regenerate && !existsSync(stamp)) return;
  const recipe = join(import.meta.dirname, "proportions.py");
  const image = receipt.image_id;
  if (!/^sha256:[a-f0-9]{64}$/.test(image) || baseline.builder !== "passenger_gloss@3")
    throw Error("Expected the passenger_gloss v3 review image");
  const signatures = { baseline: baseline.hash, image, recipe: sha(readFileSync(recipe)) };
  const variants = [
    ["B", "圆肚"],
    ["C", "短腿"],
  ];
  if (regenerate) {
    mkdirSync(dir, { recursive: true });
    const temp = mkdtempSync(join(dir, "render-"));
    try {
      for (const [id] of variants) {
        console.log("Blender · " + id);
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
            temp + ":/review",
            "--entrypoint",
            "/usr/bin/blender",
            image,
            "-b",
            "-t",
            "6",
            "-noaudio",
            "--factory-startup",
            "--python-exit-code",
            "1",
            "-P",
            "/lab.py",
            "--",
            id,
          ],
          { timeout: 120000 },
        );
      }
      for (const [id] of variants)
        for (const ext of ["glb", "png"]) {
          const file = id + "." + ext;
          const bytes = readFileSync(join(temp, file));
          signatures[file] = sha(bytes);
          writeFileSync(join(dir, file), bytes);
        }
      writeFileSync(stamp, JSON.stringify(signatures, null, 2));
    } finally {
      rmSync(temp, { recursive: true });
    }
  }
  const saved = JSON.parse(readFileSync(stamp));
  for (const [key, value] of Object.entries(signatures))
    if (saved[key] !== value)
      throw Error(
        "Stale comparison: " + key + ". Run pnpm --filter @erp4/game-bead-bus2 studio:passengers --proportions",
      );
  const records = [{ ...baseline, label: "A · 原款", shine: null }];
  function source(file) {
    const bytes = readFileSync(join(dir, file));
    if (sha(bytes) !== saved[file]) throw Error("Comparison digest mismatch: " + file);
    return { bytes, url: "./" + folder + "/" + file + "?v=" + saved[file].slice(0, 12) };
  }
  for (const [id, title] of variants) {
    const model = source(id + ".glb");
    const drive = source(id + ".png");
    const { width, height, data } = PNG.sync.read(drive.bytes);
    if (width !== 432 || height !== 60) throw Error("Invalid comparison atlas: " + id);
    for (let f = 0; f < 9; f++) {
      for (let x = 0; x < 48; x++) {
        const visible = data[(20 * width + f * 48 + x) * 4 + 3] > 0;
        if (visible !== (x >= 4 && x < 44)) throw Error("Comparison head changed: " + id);
      }
    }
    records.push({
      label: id + " · " + title,
      model: model.url,
      drive: drive.url,
      headWidth: 40,
      hash: saved[id + ".glb"],
      shine: null,
    });
  }
  return records;
}
