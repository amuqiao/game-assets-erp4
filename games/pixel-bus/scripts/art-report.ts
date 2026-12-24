// 只读 CLI，支持按轮次合并任意数量的实验。原图与还原图内嵌，报告可离线阅读。
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "@erp4/sdk";
import { decodePng } from "@erp4/sdk/png";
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
const notes = z
  .strictObject({ summary: z.string().default(""), jobs: z.record(z.string(), z.string()).default({}) })
  .parse(values.notes ? load(values.notes) : {});
for (const id of Object.keys(notes.jobs)) if (!runs.some((r) => r.job === id)) throw Error(`Unknown review job: ${id}`);
const refs = values.reference;
const references = refs
  ? readdirSync(refs)
      .filter((f) => /\.png$/i.test(f))
      .sort()
      .map((name) => {
        const img = readFileSync(join(refs, name));
        const { width, height } = decodePng(img);
        return { name, size: `${width}×${height}`, image: dataUri(img) };
      })
  : [];
if (refs && !references.length) throw Error("Reference directory has no PNG files");
const rows: ReviewSample[] = [];
for (const run of runs)
  rows.push(
    await collectReview(
      run,
      { job: getJob, children: artChildren, item: getItem, content: itemContent, evidence: imageEvidence },
      notes.jobs[run.job],
    ),
  );
// 稳定排序保留 --run 顺序，同种子同画幅直接相邻。
rows.sort((a, b) => a.size.localeCompare(b.size, "en", { numeric: true }) || (a.seed ?? -1) - (b.seed ?? -1));
const out = resolve(values.out);
if (!/\.html$/i.test(out)) throw Error("Expected an .html path");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, renderArtReview(rows, references, notes.summary));
console.log(`${rows.length} jobs · ${references.length} references · ${out}`);
