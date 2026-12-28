import { copyFileSync, mkdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { build } from "esbuild";
import { STUDIOS } from "../../src/server/studios.ts";
import { USAGES } from "../../src/server/usage.ts";
import { GAME_ID } from "../../src/shared/game.ts";

const src = import.meta.dirname;
const studio = STUDIOS.find((s) => s.id === basename(src));
if (!studio) throw Error("未登记工作台");
const dir = resolve(src, "../../../../apps/web/studios", GAME_ID, studio.id);
mkdirSync(dir, { recursive: true });
for (const file of ["index.html", "studio.css"]) copyFileSync(join(src, file), join(dir, file));
await build({
  entryPoints: [join(src, "src/main.ts")],
  outfile: join(dir, "main.js"),
  bundle: true,
  define: { USAGES: JSON.stringify(USAGES) },
  format: "esm",
  platform: "browser",
});
