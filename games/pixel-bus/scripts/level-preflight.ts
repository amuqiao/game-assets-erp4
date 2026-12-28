// 一份参数既可做库存件预检，也可原样交给 submitJob。必须显式固定种子。
import { readFile } from "node:fs/promises";
import { LevelMakeParams } from "../src/server/job-schemas.ts";
import { GAME_ID, JOB_NAMESPACE } from "../src/shared/game.ts";
import { itemContent, preflightLevel, validateLevelInput } from "./api.ts";

const file = process.argv[2];
if (!file) throw Error("usage: level-preflight.ts <level-make-params.json>");
const params = LevelMakeParams.parse(JSON.parse(await readFile(file, "utf8")));
const { artwork, spec, mechanisms, seed } = params;
if (seed === undefined) throw Error("a reproducible preflight requires seed");
await validateLevelInput(params);
const png = await itemContent(encodeURIComponent(artwork));
const check = await preflightLevel({ png_base64: Buffer.from(png).toString("base64"), spec, mechanisms, seed });
console.log(
  JSON.stringify({ game_id: GAME_ID, check, submission: { type: `${JOB_NAMESPACE}.level_make`, params } }, null, 2),
);
if (!check.ok) process.exitCode = 1;
