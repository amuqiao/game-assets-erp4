// 本地试制与 ERP4 收据分开。每次只派生一个皮肤，普通构建不启动 Blender。
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const files = ["source.blend", "model.glb", "drive.png", "shine.png", "portrait.png", "run.png"];

export function prepareClay(dir, release, sha) {
  const flag = process.argv.find((arg) => arg.startsWith("--clay="));
  const stamp = join(dir, "clay.json");
  const last = existsSync(stamp) ? JSON.parse(readFileSync(stamp)) : null;
  if (!flag && !last) return;
  if (existsSync(dir) && (!last || existsSync(join(dir, "receipt.json"))))
    throw Error("Move the existing candidate before building clay: " + dir);
  const id = flag ? flag.slice(7) : last.id;
  if (!/^[a-z][a-z0-9-]*$/.test(id)) throw Error("Invalid clay skin id");
  const recipe = join(import.meta.dirname, "clay.py");
  const skin = join(import.meta.dirname, "skins", id + ".json");
  const { label, ears } = JSON.parse(readFileSync(skin));
  const keys = ["spacing", "width", "height", "depth", "forward", "tilt"];
  if (
    typeof label !== "string" ||
    !label.trim() ||
    !ears ||
    Object.keys(ears).length !== keys.length ||
    keys.some((k) => !Number.isFinite(ears[k])) ||
    keys.slice(0, 4).some((k) => ears[k] <= 0)
  )
    throw Error("Invalid ear profile: " + skin);

  const digest = (file) => sha(readFileSync(file));
  const source = join(release, "source.json");
  const recipeLock = JSON.parse(readFileSync(source));
  const image = recipeLock.image;
  if (!/^sha256:[a-f0-9]{64}$/.test(image)) throw Error("Invalid clay bake image");
  function releasedFiles(skin) {
    const folder = join(release, "final", skin);
    const receipt = JSON.parse(readFileSync(join(folder, "receipt.json")));
    if (
      receipt.source_sha256 !== digest(source) ||
      receipt.image_id !== image ||
      receipt.builder_id !== "local_clay" ||
      receipt.version !== 1
    )
      throw Error("Invalid clay source receipt: " + folder);
    return { ...receipt.files, "model.glb": receipt.model_sha256, "source.blend": recipeLock.originals[skin] };
  }
  const master = releasedFiles("default");
  const script = digest(recipe);
  const profile = digest(skin);
  if (
    !flag &&
    (last.script !== script ||
      last.image !== image ||
      last.profile !== profile ||
      files.some((name) => last.base.files[name] !== master[name]))
  )
    throw Error("Stale clay. Run pnpm --filter @erp4/game-pixel-bus studio:passengers --clay=" + id);
  const folders = { base: ".", variant: "variant" };
  function verifyOriginals() {
    if (!last) return;
    for (const [key, folder] of Object.entries(folders)) {
      const source = join(dir, folder, "source.blend");
      if (digest(source) !== last[key].files["source.blend"])
        throw Error("Move the edited Blender project before rebuilding: " + source);
    }
  }
  verifyOriginals();
  if (!flag) return last;

  mkdirSync(dirname(dir), { recursive: true });
  const temp = mkdtempSync(join(dirname(dir), "render-"));
  try {
    // 从已发布的 C 版复制完整母版，避免空目录再次生成旧身体。
    function copyReleased(key, target, expected) {
      mkdirSync(target, { recursive: true });
      for (const name of files) {
        const file = join(release, "final", key, name);
        if (digest(file) !== expected[name]) throw Error("Clay digest mismatch: " + file);
        copyFileSync(file, join(target, name));
      }
    }
    copyReleased("default", temp, master);
    if (id === "kitten" && script === recipeLock["clay.py"] && profile === recipeLock["kitten.json"]) {
      copyReleased("kitten", join(temp, "variant"), releasedFiles("kitten"));
    } else {
      console.log("Blender · " + label);
      execFileSync(
        "docker",
        [
          "run",
          "--rm",
          "--network=none",
          "--pull=never",
          "-v",
          recipe + ":/clay.py:ro",
          "-v",
          skin + ":/skin.json:ro",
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
          "/clay.py",
        ],
        { timeout: 420000, maxBuffer: 16 * 1024 * 1024 },
      );
    }
    const result = { id, image, script, profile };
    for (const [key, folder] of Object.entries(folders)) {
      const hashes = Object.fromEntries(files.map((name) => [name, digest(join(temp, folder, name))]));
      result[key] = {
        label: key === "base" ? "默认款" : label,
        files: hashes,
        model_sha256: hashes["model.glb"],
        builder_id: "local_clay",
        version: 1,
      };
    }
    verifyOriginals();
    if (digest(recipe) !== script || digest(skin) !== profile) throw Error("Clay inputs changed during bake");
    for (const [key, folder] of Object.entries(folders)) {
      mkdirSync(join(dir, folder), { recursive: true });
      for (const name of files) copyFileSync(join(temp, folder, name), join(dir, folder, name));
    }
    writeFileSync(stamp, JSON.stringify(result, null, 2));
    return result;
  } finally {
    rmSync(temp, { recursive: true });
  }
}
