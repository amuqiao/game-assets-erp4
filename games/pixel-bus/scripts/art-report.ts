// 只读 CLI，支持按轮次合并任意数量的实验。原图与还原图内嵌，报告可离线阅读。
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "@erp4/sdk";
import { decodePng } from "@erp4/sdk/png";
import { measureGrid } from "../src/server/art/review/profile.ts";
import { artChildren, getItem, getJob, imageEvidence, itemContent } from "./api.ts";
import { collectReview, dataUri, parseRuns } from "./art-review.ts";
import { type ReviewSample, renderArtReview } from "./art-review-html.ts";

const { values } = parseArgs({
  options: {
    run: { type: "string", multiple: true },
    out: { type: "string" },
    reference: { type: "string" },
    notes: { type: "string" },
  },
});
if (!values.run?.length || !values.out)
  throw Error(
    "usage: art:report --run name=summary.json [--run ...] --out index.html [--reference dir] [--notes notes.json]",
  );
const load = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));
const runs = parseRuns(values.run, load);
const maskMap = z
  .record(
    z.string(),
    z.strictObject({ source: z.string().trim().min(1), reviewed: z.literal(true), rows: z.array(z.string()) }),
  )
  .default({});
const notes = z
  .strictObject({
    summary: z.string().default(""),
    jobs: z.record(z.string(), z.string()).default({}),
    masks: maskMap,
    referenceMasks: maskMap,
  })
  .parse(values.notes ? load(values.notes) : {});
for (const id of Object.keys({ ...notes.jobs, ...notes.masks }))
  if (!runs.some((r) => r.job === id)) throw Error(`Unknown review job: ${id}`);
const refs = values.reference;
const references = refs
  ? readdirSync(refs)
      .filter((f) => /\.png$/i.test(f))
      .sort()
      .map((name) => {
        const img = readFileSync(join(refs, name));
        const decoded = decodePng(img);
        const { width, height } = decoded;
        const mask = notes.referenceMasks[name];
        return {
          name,
          ...(mask ? { mask } : {}),
          profile: measureGrid(decoded, mask?.rows),
          size: `${width}×${height}`,
          image: dataUri(img),
        };
      })
  : [];
if (refs && !references.length) throw Error("Reference directory has no PNG files");
for (const id of Object.keys(notes.referenceMasks))
  if (!references.some((ref) => ref.name === id)) throw Error("Unknown reference mask: " + id);
const rows: ReviewSample[] = [];
for (const run of runs) {
  const row = await collectReview(
    run,
    { job: getJob, children: artChildren, item: getItem, content: itemContent, evidence: imageEvidence },
    notes.jobs[run.job],
  );
  const mask = notes.masks[run.job];
  if (!row.image && mask) throw Error("Mask for missing image: " + run.job);
  if (row.image) {
    const img = decodePng(Buffer.from(row.image.split(",")[1] as string, "base64"));
    if (row.size !== img.width + "×" + img.height) throw Error("Incorrect grid size: " + run.job);
    row.profile = measureGrid(img, mask?.rows);
    if (mask) row.mask = mask;
  }
  rows.push(row);
}
// 稳定排序保留 --run 顺序，同种子同画幅直接相邻。
rows.sort((a, b) => a.size.localeCompare(b.size, "en", { numeric: true }) || (a.seed ?? -1) - (b.seed ?? -1));
const out = resolve(values.out);
if (!/\.html$/i.test(out)) throw Error("Expected an .html path");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, renderArtReview(rows, references, notes.summary));
console.log(`${rows.length} jobs · ${references.length} references · ${out}`);
