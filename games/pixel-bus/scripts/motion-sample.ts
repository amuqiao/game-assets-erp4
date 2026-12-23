// 只生成可导入文件和命令；不调用服务，不读取凭据，不登记真实件。
// 仓库根运行：node games/pixel-bus/scripts/motion-sample.ts --out /tmp/b2-motion --title 小猫过场 --import-key cat-demo-1
// 衍生件加 --source <item-id>；改色加 --ink '#aabbcc'。生成后人工执行输出的 importItem 命令。
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { GAME_ID } from "../src/shared/game.ts";
import { motionConfig, readMotion } from "../src/shared/motion/config.ts";
import { isMotionTemplate } from "../src/shared/motion/manifest.ts";

const { values } = parseArgs({
  options: {
    out: { type: "string" },
    title: { type: "string" },
    "import-key": { type: "string" },
    source: { type: "string" },
    ink: { type: "string" },
    template: { type: "string", default: "cat_pixel" },
  },
});
if (!values.out || !values.title || values.title.length > 80 || !values["import-key"])
  throw new Error(
    "usage: motion-sample.ts --out <dir> --title <1..80 chars> --import-key <key> [--template <template>] [--ink #rrggbb] [--source <item-id>]",
  );
if (values.source !== undefined && values.source.length === 0) throw new Error("source must not be empty");
if (!isMotionTemplate(values.template)) throw new Error("Unknown motion template");
const content = JSON.stringify(motionConfig(values.template, values.ink), null, 2);
readMotion(new TextEncoder().encode(content));
const metadata = {
  product_id: "procedural_motion",
  attributes: { title: values.title },
  sources: values.source === undefined ? [] : [{ role: "derived_from_motion", position: null, item_id: values.source }],
  import_key: values["import-key"],
};
const directory = resolve(values.out);
mkdirSync(directory, { recursive: true });
const contentPath = resolve(directory, "motion.json");
const bodyPath = resolve(directory, "import.json");
writeFileSync(contentPath, `${content}\n`, { flag: "wx" });
writeFileSync(bodyPath, `${JSON.stringify({ metadata }, null, 2)}\n`, { flag: "wx" });
const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
console.log(
  `pnpm --silent erp4 api importItem --param game_id=${GAME_ID} --body ${quote(`@${bodyPath}`)} --file ${quote(`content=${contentPath}`)}`,
);
