// 仅在开发机读取 ERP4 的交付目录。生成站点只含审阅需要的模型和图片。

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { build } from "esbuild";
import { PNG } from "pngjs";
import { STUDIOS } from "../../src/server/studios.ts";
import { GAME_ID } from "../../src/shared/game.ts";
import { prepareBodies } from "./bodies.mjs";
import { prepareClay } from "./clay.mjs";
import { prepareDome } from "./dome.mjs";
import { proportions } from "./proportions.mjs";

const src = import.meta.dirname;
const root = resolve(src, "../../../..");
// 工作台 id 取自目录名，页面清单取自游戏声明；输出位置与 `pnpm studios:build` 约定一致。
const studio = STUDIOS.find(({ id }) => id === basename(src));
if (!studio) throw Error("Studio is not declared in src/server/studios.ts: " + basename(src));
const output = join(root, "apps/web/studios", GAME_ID, studio.id);
const receipts = resolve(process.env.PASSENGER_BAKES || join(root, "var/blender-review"));
const release = join(receipts, "passenger-rings");
const delivery = JSON.parse(readFileSync(join(release, "delivery-receipt.json")));
if (delivery.game_id !== GAME_ID || delivery.pack !== "passengers.rings") throw Error("Unexpected review source");
const batches = ["default", "kitten"];
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const manifest = {};
const copies = new Map();

function register(skin, dir, official, local, slot = "candidate") {
  const receipt = local ?? JSON.parse(readFileSync(join(dir, "receipt.json")));
  if (!local && receipt.game_id !== GAME_ID) throw Error("Wrong game in " + dir);

  const record = {
    label: local?.label ?? (official ? (skin === "default" ? "游戏内默认款" : "游戏内圆耳小猫") : "候选版"),
    hash: receipt.model_sha256,
    builder: receipt.builder_id + "@" + receipt.version,
    shine: null,
  };
  if (record.builder === "local_clay@1") record.sprint = 26;
  if (local) {
    const path = slot.startsWith("bodies/") ? slot : slot === "variant" ? "default/variant" : "default";
    record.source = "./experiments/" + path + "/source.blend?v=" + local.files["source.blend"].slice(0, 12);
  }
  const sizes = { drive: [432, 60], portrait: [384, 384], run: [2048, 256], shine: [48, 60] };
  const names = ["model", "drive", "portrait", "run"];
  if (official || receipt.files["shine.png"]) names.push("shine");
  for (const name of names) {
    const file = name === "model" ? "model.glb" : name + ".png";
    const bytes = readFileSync(join(dir, file));
    const digest = sha(bytes);
    if (digest !== (name === "model" ? receipt.model_sha256 : receipt.files[file]))
      throw Error("Bake digest mismatch: " + join(dir, file));
    if (name !== "model") {
      const { width, height, data } = PNG.sync.read(bytes);
      const [w, h] = sizes[name];
      if (width !== w || height !== h) throw Error("Invalid dimensions: " + file);
      if (name === "drive") {
        // 站立帧中部没有四肢，量出实际头宽，允许候选与正式版留边不同。
        const row = Array.from({ length: 48 }, (_, x) => data[(20 * width + x) * 4 + 3] > 0);
        record.headWidth = row.lastIndexOf(true) - row.indexOf(true) + 1;
        if (!row.includes(true) || (official && record.headWidth !== 40)) throw Error("Invalid head width: " + dir);
      }
    }
    if (official && name !== "model" && name !== "run") {
      const key = (name === "shine" ? "default" : skin) + "." + name;
      if (
        !delivery.items[key] ||
        !delivery.sources.some((row) => row.item_id === delivery.items[key] && row.sha256 === digest)
      )
        throw Error("Published item mismatch: " + key);
      record.album = delivery.pack;
    }
    const path = "baked/" + skin + "/" + (official ? "baseline/" : slot + "/") + file;
    copies.set(path, bytes);
    record[name] = "./" + path + "?v=" + digest.slice(0, 12);
  }
  return record;
}

// 旧比例实验依赖当时的头部网格与骨架，保留原始模型和制作镜像。
const studyDir = join(receipts, "passenger-stride/final/default");
const source = JSON.parse(readFileSync(join(studyDir, "receipt.json")));
for (const skin of batches) {
  const baseline = register(skin, join(release, "final", skin), true);
  const candidate = join(output, "experiments", skin);
  const captures = {};
  for (const key of ["shop", "dense", "running", "boost"]) {
    const file = "captures/" + baseline.hash.slice(0, 12) + "/bead-" + skin + "-" + key + ".png";
    if (existsSync(join(output, file))) captures[key] = "./" + file;
  }
  manifest[skin] = { baseline, captures };
  const clay = skin === "default" && prepareClay(candidate, release, sha);
  if (existsSync(candidate)) manifest[skin].candidate = register(skin, candidate, false, clay?.base);
  if (clay) manifest[skin].variant = register(skin, join(candidate, "variant"), false, clay.variant, "variant");
}
// A 固定为旧的展臂原件，不能随游戏切换成 C，否则对照失去基准。
manifest.default.bodies = prepareBodies(output, join(receipts, "passenger-swing/final/default"), sha, register);
const study = register("default", studyDir, false, undefined, "study");
study.album = "passengers.stride";
study.label = "历史默认款";
manifest.default.study = study;
const comparison = proportions(output, study, source, sha);
if (comparison) manifest.default.proportions = comparison;
prepareDome(output, release, sha, manifest);
const result = await build({
  entryPoints: [join(src, "app.js")],
  bundle: true,
  format: "esm",
  target: "es2022",
  minify: true,
  write: false,
  legalComments: "inline",
  define: { STUDIO_PAGES: JSON.stringify(studio.pages) },
});
for (const [path, bytes] of copies) {
  const file = join(output, path);
  mkdirSync(resolve(file, ".."), { recursive: true });
  writeFileSync(file, bytes);
}
copyFileSync(join(src, "../../node_modules/three/LICENSE"), join(output, "THREE-LICENSE.txt"));
writeFileSync(join(output, "app.js"), result.outputFiles[0].contents);
writeFileSync(join(output, "assets.json"), JSON.stringify(manifest, null, 2));
const html = readFileSync(join(src, "index.html"), "utf8").replace("__STUDIO_HOME__", `/games/${GAME_ID}/studios`);
for (const page of ["index", ...studio.pages.map((page) => page.id)]) writeFileSync(join(output, page + ".html"), html);
for (const css of ["style.css", "level.css", "compare.css", "bodies.css"]) {
  copyFileSync(join(src, css), join(output, css));
}
console.log("Passenger Studio · " + output + "/index.html");
