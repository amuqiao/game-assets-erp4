import { readFileSync, writeFileSync } from "node:fs";
import { artworkPng } from "/Users/admin/Code/Game/other/game-assets-erp4/games/bead-bus2/src/server/art/artwork-file.ts";
import { assessImage } from "/Users/admin/Code/Game/other/game-assets-erp4/games/bead-bus2/src/server/art/pipeline.ts";
import { artSizeByKey } from "/Users/admin/Code/Game/other/game-assets-erp4/games/bead-bus2/src/server/art/sizes.ts";
const dir = process.argv[2] as string;
const rows = JSON.parse(readFileSync(`${dir}/evidence.json`, "utf8")) as { id: string; size: string }[];
let n = 0;
for (const r of rows) {
  if (r.size !== "s17x18") continue;
  const a = assessImage(new Uint8Array(readFileSync(`${dir}/img/${r.id}.png`)), artSizeByKey("s17x18"));
  if (a.chosen === null) { console.log("rej", r.id, a.problems); continue; }
  writeFileSync(`${dir}/grid/${r.id}.s17x18.png`, artworkPng(a.chosen.grid)); n++;
}
console.log(n);
